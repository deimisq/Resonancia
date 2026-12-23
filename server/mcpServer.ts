import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import express, { Express, Request, RequestHandler, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { asyncRoute } from "./asyncRoute.ts";
import { McpOAuthProvider, registerRateLimit } from "./mcpOAuth.ts";
import { dialogueBody, dialogueShape, generateForUser, speechBody, speechShape, SynthDeps } from "./synth.ts";

interface Deps extends SynthDeps {
  requireVerifiedAuth: RequestHandler;
  publicUrl: string;
}

const AUDIO_ID_RE = /^[A-Za-z0-9_-]{32}$/;
const AUDIO_TTL_MS = 24 * 3600_000;
const INLINE_MAX_B64 = 4_000_000;

export function mountMcp(app: Express, d: Deps): void {
  const provider = new McpOAuthProvider(d.vaultSecret, d.dataDir);
  const base = new URL(d.publicUrl);
  const resource = new URL("/mcp", base);
  const audioDir = path.join(d.dataDir, "mcp-audio");

  app.post("/register", registerRateLimit);
  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: base,
      baseUrl: base,
      resourceServerUrl: resource,
      scopesSupported: ["tts"],
      resourceName: "Resonancia",
      // The SDK limiter needs trust-proxy handling; /register has its own limiter above.
      authorizationOptions: { rateLimit: false },
      clientRegistrationOptions: { rateLimit: false },
      tokenOptions: { rateLimit: false },
      revocationOptions: { rateLimit: false },
    })
  );

  // Some clients probe the root path; the SDK only serves the /mcp-suffixed one.
  app.get("/.well-known/oauth-protected-resource", (_req, res) => res.redirect(307, getOAuthProtectedResourceMetadataUrl(resource)));

  // Consent page must not be framed (clickjacking).
  app.use("/oauth/consent", (_req, res, next) => {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    next();
  });

  const json = express.json({ limit: "4kb" });
  app.get("/api/oauth/request/:id", d.requireVerifiedAuth, asyncRoute(async (req, res) => {
    const info = await provider.getPendingRequest(String(req.params.id));
    if (!info) { res.status(404).json({ error: "La solicitud expiró. Vuelve a conectar desde tu aplicación." }); return; }
    res.json(info);
  }));
  for (const action of ["approve", "deny"] as const) {
    app.post(`/api/oauth/${action}`, d.requireVerifiedAuth, json, (req: any, res) => {
      const id = String(req.body?.req || "");
      const redirectUrl = action === "approve" ? provider.approveRequest(id, req.authUser.uid) : provider.denyRequest(id);
      if (!redirectUrl) { res.status(404).json({ error: "La solicitud expiró. Vuelve a conectar desde tu aplicación." }); return; }
      res.json({ redirectUrl });
    });
  }

  // ---- Audio hosting for generated files ----
  app.get("/mcp/audio/:id.wav", (req, res) => {
    const id = String(req.params.id);
    if (!AUDIO_ID_RE.test(id)) { res.status(404).end(); return; }
    res.type("audio/wav").sendFile(path.resolve(audioDir, `${id}.wav`), (err) => { if (err && !res.headersSent) res.status(404).end(); });
  });
  setInterval(async () => {
    for (const f of await fsp.readdir(audioDir).catch(() => [] as string[])) {
      const p = path.join(audioDir, f);
      const st = await fsp.stat(p).catch(() => undefined);
      if (st && Date.now() - st.mtimeMs > AUDIO_TTL_MS) await fsp.unlink(p).catch(() => {});
    }
  }, 3600_000).unref();

  // ---- Tools ----
  async function synth(uid: string, body: Record<string, unknown>) {
    const err = (text: string) => ({ isError: true as const, content: [{ type: "text" as const, text }] });
    const result = await generateForUser(d, uid, body);
    if (result.status >= 400) return err(result.body?.error || "No se pudo generar el audio.");

    const id = crypto.randomBytes(24).toString("base64url");
    await fsp.mkdir(audioDir, { recursive: true });
    await fsp.writeFile(path.join(audioDir, `${id}.wav`), Buffer.from(result.body.audioBase64, "base64"));
    const url = `${d.publicUrl}/mcp/audio/${id}.wav`;
    const secs = Math.round(Number(result.body.durationSeconds) || 0);
    const content: Array<{ type: "text"; text: string } | { type: "audio"; data: string; mimeType: string }> = [
      { type: "text", text: `Audio generado (${secs} s). Descárgalo aquí (disponible 24 h): ${url}` },
    ];
    if (result.body.audioBase64.length < INLINE_MAX_B64) content.push({ type: "audio", data: result.body.audioBase64, mimeType: "audio/wav" });
    return { content };
  }

  const uidOf = (extra: { authInfo?: { extra?: Record<string, unknown> } }) => String(extra.authInfo?.extra?.uid);

  function buildServer(): McpServer {
    const server = new McpServer({ name: "resonancia", version: "1.0.0" });
    server.registerTool(
      "generate_speech",
      {
        description: "Genera audio de voz (TTS) a partir de un texto con una voz de Gemini. Devuelve un enlace de descarga WAV.",
        inputSchema: speechShape,
      },
      (input, extra) => synth(uidOf(extra), speechBody(input))
    );
    server.registerTool(
      "generate_dialogue",
      {
        description: "Genera un diálogo de varias voces con Gemini. Devuelve un enlace de descarga WAV.",
        inputSchema: dialogueShape(),
      },
      (input, extra) => synth(uidOf(extra), dialogueBody(input))
    );
    return server;
  }

  const bearer = requireBearerAuth({ verifier: provider, requiredScopes: ["tts"], resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource) });
  app.post("/mcp", bearer, express.json({ limit: "1mb" }), async (req: Request, res: Response) => {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Error interno" }, id: null });
    }
  });
  app.all("/mcp", (_req, res) => {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Método no permitido." }, id: null });
  });
}
