import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import express from "express";
import { ApiKeyStore, mountPublicApi } from "./publicApi.ts";
import { encryptVault, writeFileAtomic } from "./userData.ts";

const WAV = Buffer.from("RIFF0000WAVEfake");
let dataDir: string;
let base: string;
let server: import("node:http").Server;
let allow = true;
let upstreamStatus = 200;
let seen: any;

before(async () => {
  dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), "api-test-"));
  await writeFileAtomic(path.join(dataDir, "vault", "userA.json"), encryptVault("secret", "userA", { geminiKey: "AIza-A" }));
  const app = express();
  mountPublicApi(app, {
    requireVerifiedAuth: (req: any, res, next) => {
      const uid = req.header("x-test-uid");
      if (!uid) return void res.status(401).json({ error: "no" });
      req.authUser = { uid, email: "" };
      next();
    },
    userRateLimiter: (_req, _res, next) => next(),
    consumeRateLimit: () => allow,
    ttsGenerateHandler: async (req: any, res: any) => {
      seen = { uid: req.authUser.uid, key: req.header("x-gemini-key"), body: req.body };
      if (upstreamStatus !== 200) return void res.status(upstreamStatus).json({ error: "upstream" });
      res.json({ audioBase64: WAV.toString("base64"), mimeType: "audio/wav", durationSeconds: 1.5 });
    },
    dataDir,
    vaultSecret: "secret",
  });
  await new Promise<void>((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await fsp.rm(dataDir, { recursive: true, force: true });
});

const manage = (method: string, url: string, uid: string, body?: unknown) =>
  fetch(base + url, { method, headers: { "x-test-uid": uid, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const createKey = async (uid: string) => (await (await manage("POST", "/api/api-keys", uid, { name: " ci " })).json()) as any;
const call = (key: string | undefined, url: string, body?: unknown, type = "application/json") =>
  fetch(base + url, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": type },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

test("create, generate, isolate, persist and revoke", async () => {
  const made = await manage("POST", "/api/api-keys", "userA", { name: " ci " });
  assert.equal(made.status, 201);
  assert.equal(made.headers.get("cache-control"), "no-store");
  const { key, id, name, prefix } = (await made.json()) as any;
  assert.equal(name, "ci");
  assert.equal(prefix, key.slice(0, 12));
  const stored = await fsp.readFile(path.join(dataDir, "api-keys", "store.json"), "utf8");
  assert.ok(!stored.includes(key));

  const speech = await call(key, "/api/v1/speech", { text: " hola " });
  assert.equal(speech.status, 200);
  assert.equal(speech.headers.get("content-type"), "audio/wav");
  assert.equal(speech.headers.get("x-audio-duration-seconds"), "1.5");
  assert.deepEqual(Buffer.from(await speech.arrayBuffer()), WAV);
  assert.deepEqual(seen, { uid: "userA", key: "AIza-A", body: { mode: "single", model: "gemini-3.8-flash-tts", text: "hola", voiceName: "Kore", style: "" } });

  const dialogue = await call(key, "/api/v1/dialogue", { speakers: [{ speaker: " Ana ", voice: "Puck" }], lines: [{ speaker: "Ana", text: "hola" }] });
  assert.equal(dialogue.status, 200);
  assert.deepEqual((seen as any).body.speakers, [{ speaker: "Ana", voiceName: "Puck", style: "" }]);

  for (const bad of [undefined, "rsn_short", key.slice(0, -1) + (key.endsWith("A") ? "B" : "A")]) {
    const r = await call(bad, "/api/v1/voices");
    assert.equal(r.status, 401);
    assert.equal(r.headers.get("www-authenticate"), "Bearer");
  }
  // Auth runs before the body is parsed.
  assert.equal((await call(undefined, "/api/v1/speech", "{broken")).status, 401);

  assert.deepEqual(((await (await manage("GET", "/api/api-keys", "userB")).json()) as any).keys, []);
  assert.equal((await manage("DELETE", `/api/api-keys/${id}`, "userB")).status, 404);
  const [listed] = ((await (await manage("GET", "/api/api-keys", "userA")).json()) as any).keys;
  assert.deepEqual(Object.keys(listed).sort(), ["createdAt", "id", "name", "prefix"]);

  assert.equal(await new ApiKeyStore(dataDir).verify(key), "userA");
  assert.equal((await manage("DELETE", `/api/api-keys/${id}`, "userA")).status, 200);
  assert.equal((await call(key, "/api/v1/voices")).status, 401);
  assert.equal(await new ApiKeyStore(dataDir).verify(key), undefined);
});

test("validation, missing vault and rate limit", async () => {
  const { key } = await createKey("userA");
  const speakers = [{ speaker: "Ana", voice: "Kore" }];
  const line = { speaker: "Ana", text: "hola" };
  const cases: Array<[string, unknown, RegExp, string?]> = [
    ["speech", { text: "x", voice: "Nope" }, /^voice:/],
    ["speech", { text: "x", extra: 1 }, /extra/],
    ["speech", { text: "   " }, /^text:/],
    ["speech", "{broken", /JSON/],
    ["speech", "hola", /JSON/, "text/plain"],
    ["dialogue", { speakers, lines: [{ speaker: "Luis", text: "x" }] }, /^lines\.0\.speaker:/],
    ["dialogue", { speakers: [...speakers, ...speakers], lines: [line] }, /^speakers\.1\.speaker:/],
    ["dialogue", { speakers, lines: [{ ...line, extra: 1 }] }, /^lines\.0:.*extra/],
    ["dialogue", { speakers, lines: Array(41).fill(line) }, /^lines:/],
    ["dialogue", { speakers, lines: Array(7).fill({ speaker: "Ana", text: "a".repeat(2500) }) }, /^lines:.*15000/],
  ];
  for (const [route, body, error, type] of cases) {
    const r = await call(key, `/api/v1/${route}`, body, type);
    assert.equal(r.status, 400, String(error));
    assert.match(((await r.json()) as any).error, error);
  }

  const noVault = await createKey("userB");
  assert.equal((await call(noVault.key, "/api/v1/speech", { text: "x" })).status, 409);

  allow = false;
  const limited = await call(key, "/api/v1/speech", { text: "x" });
  allow = true;
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "15");

  for (upstreamStatus of [401, 404]) assert.equal((await call(key, "/api/v1/speech", { text: "x" })).status, 502);
  upstreamStatus = 200;

  assert.equal((await manage("POST", "/api/api-keys", "userA", { name: " " })).status, 400);
});

test("parallel creates respect the limit", async () => {
  const statuses = await Promise.all(Array.from({ length: 15 }, () => manage("POST", "/api/api-keys", "userC", { name: "k" }).then((r) => r.status)));
  assert.equal(statuses.filter((s) => s === 201).length, 10);
  assert.equal(statuses.filter((s) => s === 409).length, 5);
  assert.equal((await new ApiKeyStore(dataDir).list("userC")).length, 10);
});

test("corrupt store is never overwritten and a failed load is retried", async () => {
  const dir = path.join(dataDir, "corrupt");
  const file = path.join(dir, "api-keys", "store.json");
  await writeFileAtomic(file, "{oops");
  const store = new ApiKeyStore(dir);
  await assert.rejects(store.create("u", "n"));
  await assert.rejects(store.list("u"));
  assert.equal(await fsp.readFile(file, "utf8"), "{oops");
  await fsp.writeFile(file, "{}");
  assert.ok(await store.create("u", "n"));
});

test("a revoke whose write fails rejects the key at once and can be retried", async () => {
  const dir = path.join(dataDir, "revoke-fail");
  const store = new ApiKeyStore(dir);
  const { key, id } = (await store.create("u", "n"))!;
  const save = (store as any).save;
  (store as any).save = async () => { throw new Error("disk full"); };
  await assert.rejects(store.revoke("u", id));
  assert.equal(await store.verify(key), undefined);
  (store as any).save = save;
  assert.equal(await store.revoke("u", id), true);
  assert.equal(await new ApiKeyStore(dir).verify(key), undefined);
});
