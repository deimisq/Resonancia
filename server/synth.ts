// Speech generation shared by the MCP tools and the public REST API.
import fsp from "fs/promises";
import path from "path";
import { z } from "zod";
import { decryptVault } from "./userData.ts";

export interface SynthDeps {
  consumeRateLimit: (uid: string, cost?: number) => boolean;
  ttsGenerateHandler: (req: any, res: any) => Promise<void>;
  dataDir: string;
  vaultSecret: string;
}

export const VOICES = ["Kore", "Zephyr", "Puck", "Charon", "Fenrir"] as const;
const NO_KEY = "No hay clave de Gemini sincronizada. Abre Resonancia, guarda tu clave y activa la sincronización entre dispositivos.";

export const speechShape = {
  text: z.string().trim().min(1).max(5000).describe("Texto a locutar"),
  voice: z.enum(VOICES).default("Kore").describe("Voz"),
  style: z.string().max(500).optional().describe("Estilo o tono de la locución (opcional)"),
  lite: z.boolean().default(false).describe("Usar el modelo Lite (más rápido y económico)"),
};

const speakerName = z.string().trim().min(1).max(40);

// `object` lets the REST API reject unknown nested fields while MCP keeps ignoring them.
export const dialogueShape = (object: typeof z.object = z.object) => ({
  speakers: z.array(object({ speaker: speakerName, voice: z.enum(VOICES), style: z.string().max(500).optional() })).min(1).max(8),
  lines: z.array(object({ speaker: speakerName, text: z.string().trim().min(1).max(2500) })).min(1).max(40),
});

export function speechBody({ text, voice, style, lite }: z.output<z.ZodObject<typeof speechShape>>) {
  return {
    mode: "single",
    model: lite ? "gemini-3.8-flash-lite-tts" : "gemini-3.8-flash-tts",
    text,
    voiceName: voice,
    style: style ?? "",
  };
}

export function dialogueBody({ speakers, lines }: z.output<z.ZodObject<ReturnType<typeof dialogueShape>>>) {
  return {
    mode: "dialogue",
    model: "gemini-3.8-flash-tts",
    speakers: speakers.map((s) => ({ speaker: s.speaker, voiceName: s.voice, style: s.style ?? "" })),
    lines,
  };
}

// Runs the web TTS handler in-process with the user's synced Gemini key.
export async function generateForUser(d: SynthDeps, uid: string, body: Record<string, unknown>): Promise<{ status: number; body: any }> {
  if (!d.consumeRateLimit(uid)) return { status: 429, body: { error: "Demasiadas solicitudes. Espera unos segundos.", retryAfterSeconds: 15 } };
  let geminiKey: string | undefined;
  try {
    geminiKey = (decryptVault(d.vaultSecret, uid, await fsp.readFile(path.join(d.dataDir, "vault", `${uid}.json`), "utf8")) as { geminiKey?: string }).geminiKey;
  } catch { /* no vault yet */ }
  if (!geminiKey) return { status: 409, body: { error: NO_KEY } };

  const result = await new Promise<{ status: number; body: any }>((resolve) => {
    let status = 200;
    const fakeRes = { status(n: number) { status = n; return fakeRes; }, json(b: unknown) { resolve({ status, body: b }); return fakeRes; } };
    const fakeReq = { body, authUser: { uid, email: "" }, header: (n: string) => (n.toLowerCase() === "x-gemini-key" ? geminiKey : undefined) };
    d.ttsGenerateHandler(fakeReq, fakeRes).catch(() => resolve({ status: 500, body: { error: "Error interno al generar el audio." } }));
  });
  if (result.status < 400 && !result.body?.audioBase64) return { status: 502, body: { error: result.body?.error || "No se pudo generar el audio." } };
  return result;
}
