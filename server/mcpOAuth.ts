import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import type { Request, Response, NextFunction } from "express";
import type { OAuthServerProvider, AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { InvalidClientMetadataError, InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { writeFileAtomic } from "./userData.ts";

const ACCESS_TTL_S = 3600;
const REFRESH_TTL_S = 30 * 24 * 3600;
const PENDING_TTL_MS = 10 * 60_000;
const CODE_TTL_MS = 5 * 60_000;
const MAX_CLIENTS = 5000;

const b64u = (b: Buffer) => b.toString("base64url");
const rand = () => b64u(crypto.randomBytes(32));
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const now = () => Math.floor(Date.now() / 1000);

interface Pending { clientId: string; redirectUri: string; codeChallenge: string; state?: string; scopes: string[]; resource?: string; exp: number }
interface Code extends Pending { uid: string }
interface RefreshRec { uid: string; clientId: string; scopes: string[]; exp: number }
interface Store { clients: Record<string, OAuthClientInformationFull>; refresh: Record<string, RefreshRec> }

export class McpOAuthProvider implements OAuthServerProvider {
  private store?: Store;
  private pending = new Map<string, Pending>();
  private codes = new Map<string, Code>();
  private accessKey: Buffer;
  private storeFile: string;

  constructor(vaultSecret: string, dataDir: string) {
    this.accessKey = crypto.createHmac("sha256", vaultSecret).update("mcp-access").digest();
    this.storeFile = path.join(dataDir, "oauth", "store.json");
    setInterval(() => this.sweep(), 60_000).unref();
  }

  private sweep() {
    const t = Date.now();
    for (const [k, v] of this.pending) if (v.exp < t) this.pending.delete(k);
    for (const [k, v] of this.codes) if (v.exp < t) this.codes.delete(k);
  }

  private async load(): Promise<Store> {
    if (this.store) return this.store;
    try {
      this.store = JSON.parse(await fsp.readFile(this.storeFile, "utf8"));
    } catch {
      this.store = { clients: {}, refresh: {} };
    }
    return this.store!;
  }

  // shortcut: whole-file rewrite on each change; move to a DB if clients/tokens reach many thousands.
  private async save() {
    const s = await this.load();
    const t = now();
    for (const [k, v] of Object.entries(s.refresh)) if (v.exp < t) delete s.refresh[k];
    await writeFileAtomic(this.storeFile, JSON.stringify(s));
  }

  clientsStore = {
    getClient: async (id: string) => (await this.load()).clients[id],
    registerClient: async (c: Omit<OAuthClientInformationFull, "client_id" | "client_id_issued_at"> & Partial<OAuthClientInformationFull>) => {
      const s = await this.load();
      if (Object.keys(s.clients).length >= MAX_CLIENTS) throw new InvalidClientMetadataError("Límite de clientes alcanzado.");
      for (const u of c.redirect_uris) {
        const url = new URL(String(u));
        const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
        if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
          throw new InvalidClientMetadataError("redirect_uri debe usar https (o http en localhost).");
        }
      }
      const full = c as OAuthClientInformationFull;
      s.clients[full.client_id] = full;
      await this.save();
      return full;
    },
  };

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    const id = rand();
    this.pending.set(id, {
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      state: params.state,
      scopes: params.scopes?.length ? params.scopes : ["tts"],
      resource: params.resource?.href,
      exp: Date.now() + PENDING_TTL_MS,
    });
    res.redirect(`/oauth/consent?req=${id}`);
  }

  async getPendingRequest(reqId: string) {
    const p = this.pending.get(reqId);
    if (!p || p.exp < Date.now()) return undefined;
    const client = (await this.load()).clients[p.clientId];
    return { clientName: client?.client_name || "Una aplicación", redirectHost: new URL(p.redirectUri).host };
  }

  private takePending(reqId: string): Pending | undefined {
    const p = this.pending.get(reqId);
    this.pending.delete(reqId);
    return p && p.exp >= Date.now() ? p : undefined;
  }

  private redirect(p: Pending, q: Record<string, string>): string {
    const u = new URL(p.redirectUri);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    if (p.state) u.searchParams.set("state", p.state);
    return u.href;
  }

  approveRequest(reqId: string, uid: string): string | undefined {
    const p = this.takePending(reqId);
    if (!p) return undefined;
    const code = rand();
    this.codes.set(code, { ...p, uid, exp: Date.now() + CODE_TTL_MS });
    return this.redirect(p, { code });
  }

  denyRequest(reqId: string): string | undefined {
    const p = this.takePending(reqId);
    return p && this.redirect(p, { error: "access_denied" });
  }

  async challengeForAuthorizationCode(_c: OAuthClientInformationFull, code: string): Promise<string> {
    const rec = this.codes.get(code);
    if (!rec || rec.exp < Date.now()) throw new InvalidGrantError("Código inválido o expirado.");
    return rec.codeChallenge;
  }

  async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, _v?: string, redirectUri?: string): Promise<OAuthTokens> {
    const rec = this.codes.get(code);
    this.codes.delete(code); // single use
    if (!rec || rec.exp < Date.now() || rec.clientId !== client.client_id || (redirectUri && rec.redirectUri !== redirectUri)) {
      throw new InvalidGrantError("Código inválido o expirado.");
    }
    return this.issue(rec.uid, rec.clientId, rec.scopes);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string): Promise<OAuthTokens> {
    const s = await this.load();
    const key = sha256(refreshToken);
    const rec = s.refresh[key];
    if (!rec || rec.exp < now() || rec.clientId !== client.client_id) throw new InvalidGrantError("Refresh token inválido o expirado.");
    delete s.refresh[key]; // rotate
    return this.issue(rec.uid, rec.clientId, rec.scopes);
  }

  async issue(uid: string, clientId: string, scopes: string[]): Promise<OAuthTokens> {
    const s = await this.load();
    const refresh = rand();
    s.refresh[sha256(refresh)] = { uid, clientId, scopes, exp: now() + REFRESH_TTL_S };
    await this.save();
    return {
      access_token: this.signAccess({ uid, clientId, scopes, exp: now() + ACCESS_TTL_S }),
      token_type: "Bearer",
      expires_in: ACCESS_TTL_S,
      scope: scopes.join(" "),
      refresh_token: refresh,
    };
  }

  signAccess(payload: { uid: string; clientId: string; scopes: string[]; exp: number }): string {
    const body = b64u(Buffer.from(JSON.stringify(payload)));
    return `rmcp_${body}.${b64u(crypto.createHmac("sha256", this.accessKey).update(body).digest())}`;
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const bad = new InvalidTokenError("Token inválido o expirado.");
    if (!token.startsWith("rmcp_")) throw bad;
    const [body, sig] = token.slice(5).split(".");
    if (!body || !sig) throw bad;
    const expected = crypto.createHmac("sha256", this.accessKey).update(body).digest();
    const given = Buffer.from(sig, "base64url");
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw bad;
    let p: { uid: string; clientId: string; scopes: string[]; exp: number };
    try { p = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { throw bad; }
    if (typeof p.exp !== "number" || p.exp < now()) throw bad;
    return { token, clientId: p.clientId, scopes: p.scopes, expiresAt: p.exp, extra: { uid: p.uid } };
  }

  async revokeToken(client: OAuthClientInformationFull, request: { token: string }): Promise<void> {
    const s = await this.load();
    const key = sha256(request.token);
    if (s.refresh[key]?.clientId === client.client_id) {
      delete s.refresh[key];
      await this.save();
    }
  }
}

// Unauthenticated DCR: cap registrations per IP (in-memory; behind a proxy without trust proxy this is a global cap).
const regHits = new Map<string, number[]>();
export function registerRateLimit(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || "?";
  const t = Date.now();
  const hits = (regHits.get(ip) || []).filter((x) => x > t - 3600_000);
  if (hits.length >= 30) {
    res.status(429).json({ error: "too_many_requests", error_description: "Demasiados registros. Intenta más tarde." });
    return;
  }
  hits.push(t);
  regHits.set(ip, hits);
  if (regHits.size > 10_000) regHits.clear();
  next();
}
