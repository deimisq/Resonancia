// Public REST API (/api/v1) for other systems, authenticated with per-user API keys.
import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import express, { ErrorRequestHandler, Express, NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { dialogueBody, dialogueShape, generateForUser, speechBody, speechShape, SynthDeps, VOICES } from "./synth.ts";
import { writeFileAtomic } from "./userData.ts";

interface Deps extends SynthDeps {
  requireVerifiedAuth: RequestHandler;
  userRateLimiter: RequestHandler;
}

interface KeyRecord { id: string; uid: string; name: string; prefix: string; createdAt: string; revoked?: true }

const KEY_RE = /^rsn_[A-Za-z0-9_-]{43}$/;
const MAX_KEYS_PER_USER = 10;
const MAX_DIALOGUE_CHARS = 15_000;
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const publicFields = ({ id, name, prefix, createdAt }: KeyRecord) => ({ id, name, prefix, createdAt });

export class ApiKeyStore {
  private file: string;
  private loading?: Promise<Record<string, KeyRecord>>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "api-keys", "store.json");
  }

  // Only a missing file means "empty": any other failure must never lead to overwriting the store.
  private load(): Promise<Record<string, KeyRecord>> {
    return (this.loading ??= fsp
      .readFile(this.file, "utf8")
      .then(
        (raw) => {
          const data = JSON.parse(raw);
          if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("api-keys/store.json inválido");
          return data as Record<string, KeyRecord>;
        },
        (e) => {
          if (e.code === "ENOENT") return {};
          throw e;
        }
      )
      .catch((e) => {
        this.loading = undefined;
        throw e;
      }));
  }

  // One mutation+write at a time, so an older snapshot can never land after a newer one.
  private mutate<T>(fn: (keys: Record<string, KeyRecord>) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => fn(await this.load()));
    this.queue = run.catch(() => {});
    return run;
  }

  // shortcut: whole-file rewrite, single process only; move to a DB if either stops being enough.
  private save(keys: Record<string, KeyRecord>) {
    return writeFileAtomic(this.file, JSON.stringify(keys));
  }

  // Resolves to undefined when the user is at the key limit.
  create(uid: string, name: string) {
    return this.mutate(async (keys) => {
      if (Object.values(keys).filter((k) => k.uid === uid).length >= MAX_KEYS_PER_USER) return undefined;
      const key = `rsn_${crypto.randomBytes(32).toString("base64url")}`;
      const hash = sha256(key);
      const rec: KeyRecord = { id: crypto.randomUUID(), uid, name, prefix: key.slice(0, 12), createdAt: new Date().toISOString() };
      keys[hash] = rec;
      try {
        await this.save(keys);
      } catch (e) {
        delete keys[hash];
        throw e;
      }
      return { key, ...publicFields(rec) };
    });
  }

  async list(uid: string) {
    return Object.values(await this.load()).filter((k) => k.uid === uid).map(publicFields);
  }

  revoke(uid: string, id: string): Promise<boolean> {
    return this.mutate(async (keys) => {
      const hash = Object.keys(keys).find((h) => keys[h].id === id && keys[h].uid === uid);
      if (!hash) return false;
      keys[hash].revoked = true; // rejected at once; the record stays if the write fails, so a retry can persist it
      const { [hash]: _gone, ...rest } = keys;
      await this.save(rest);
      delete keys[hash];
      return true;
    });
  }

  async verify(key: string): Promise<string | undefined> {
    if (!KEY_RE.test(key)) return undefined;
    const rec = (await this.load())[sha256(key)];
    return rec && !rec.revoked ? rec.uid : undefined;
  }
}

// Express 4 ignores rejected promises.
const safe = (fn: (req: any, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler => (req, res, next) => {
  fn(req, res, next).catch(next);
};

// Body-parser errors and anything passed to next() end as JSON.
const onError: ErrorRequestHandler = (err, req, res, _next) => {
  const status = Number(err?.status) >= 400 && Number(err?.status) < 500 ? Number(err.status) : 500;
  if (status === 500) console.error(`[API] ${req.method} ${req.path}: ${String(err?.message).slice(0, 200)}`);
  if (!res.headersSent) res.status(status).json({ error: status === 500 ? "Error interno." : "Solicitud inválida. Verifica el cuerpo JSON." });
};

const spanish = { error: z.locales.es().localeError };

// Returns the parsed body, or answers 400 naming the offending field.
function parse<T>(schema: z.ZodType<T>, req: Request, res: Response): T | undefined {
  if (!req.is("application/json")) {
    res.status(400).json({ error: "Envía un cuerpo JSON con Content-Type: application/json." });
    return undefined;
  }
  const r = schema.safeParse(req.body, spanish);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  res.status(400).json({ error: `${issue.path.join(".") || "body"}: ${issue.message}` });
  return undefined;
}

const nameSchema = z.strictObject({ name: z.string().trim().min(1).max(60) });
const speechSchema = z.strictObject(speechShape);
const dialogueSchema = z.strictObject(dialogueShape(z.strictObject as typeof z.object)).superRefine(({ speakers, lines }, ctx) => {
  const names = new Set<string>();
  speakers.forEach(({ speaker }, i) => {
    if (names.has(speaker)) ctx.addIssue({ code: "custom", path: ["speakers", i, "speaker"], message: "Locutor duplicado." });
    names.add(speaker);
  });
  lines.forEach(({ speaker }, i) => {
    if (!names.has(speaker)) ctx.addIssue({ code: "custom", path: ["lines", i, "speaker"], message: "Locutor no declarado en speakers." });
  });
  if (lines.reduce((n, l) => n + l.text.length, 0) > MAX_DIALOGUE_CHARS) {
    ctx.addIssue({ code: "custom", path: ["lines"], message: `El texto total supera los ${MAX_DIALOGUE_CHARS} caracteres.` });
  }
});

export function mountPublicApi(app: Express, d: Deps): void {
  const store = new ApiKeyStore(d.dataDir);

  // ---- Key management (signed-in web users) ----
  const user = [d.requireVerifiedAuth, d.userRateLimiter];
  app.get("/api/api-keys", user, safe(async (req, res) => {
    res.json({ keys: await store.list(req.authUser.uid) });
  }), onError);
  app.post("/api/api-keys", user, express.json({ limit: "4kb" }), safe(async (req, res) => {
    const body = parse(nameSchema, req, res);
    if (!body) return;
    const created = await store.create(req.authUser.uid, body.name);
    if (!created) return res.status(409).json({ error: `Máximo ${MAX_KEYS_PER_USER} claves de API. Revoca una para crear otra.` });
    res.status(201).set("Cache-Control", "no-store").json(created);
  }), onError);
  app.delete("/api/api-keys/:id", user, safe(async (req, res) => {
    if (!(await store.revoke(req.authUser.uid, req.params.id))) return res.status(404).json({ error: "Clave no encontrada." });
    res.json({ ok: true });
  }), onError);

  // ---- Public API (API key only) ----
  const apiKey = safe(async (req, res, next) => {
    const key = /^Bearer (\S+)$/i.exec(req.header("authorization") || "")?.[1];
    const uid = key && (await store.verify(key));
    if (!uid) return res.status(401).set("WWW-Authenticate", "Bearer").json({ error: "Clave de API inválida o ausente." });
    res.locals.uid = uid;
    next();
  });

  const generate = <T>(schema: z.ZodType<T>, toBody: (input: T) => Record<string, unknown>) =>
    safe(async (req, res) => {
      const input = parse(schema, req, res);
      if (!input) return;
      const { status, body } = await generateForUser(d, res.locals.uid, toBody(input));
      if (status >= 400) {
        const retryAfterSeconds = body?.retryAfterSeconds;
        if (retryAfterSeconds) res.set("Retry-After", String(retryAfterSeconds));
        // An upstream 401/404 is not about the caller's API key or this route.
        return res.status(status === 401 || status === 404 ? 502 : status).json({ error: body?.error || "No se pudo generar el audio.", retryAfterSeconds });
      }
      res
        .set({ "Content-Type": body.mimeType || "audio/wav", "X-Audio-Duration-Seconds": String(body.durationSeconds ?? 0), "Cache-Control": "no-store" })
        .send(Buffer.from(body.audioBase64, "base64"));
    });

  const json = express.json({ limit: "256kb" });
  app.get("/api/v1/voices", apiKey, (_req: Request, res: Response) => { res.json({ voices: [...VOICES] }); }, onError);
  app.post("/api/v1/speech", apiKey, json, generate(speechSchema, speechBody), onError);
  app.post("/api/v1/dialogue", apiKey, json, generate(dialogueSchema, dialogueBody), onError);
}
