import assert from "node:assert/strict";
import os from "node:os";
import { test } from "node:test";
import { McpOAuthProvider } from "./mcpOAuth.ts";

const mk = () => new McpOAuthProvider("test-secret", os.tmpdir() + "/mcp-test-" + Math.random());
const client = (id: string) => ({ client_id: id, redirect_uris: ["https://x.test/cb"] }) as any;

test("access token roundtrip, tamper and expiry", async () => {
  const p = mk();
  const t = p.signAccess({ uid: "u1", clientId: "c", scopes: ["tts"], exp: Math.floor(Date.now() / 1000) + 60 });
  assert.equal((await p.verifyAccessToken(t)).extra?.uid, "u1");
  await assert.rejects(p.verifyAccessToken(t.slice(0, -2) + "xx"));
  const forged = "rmcp_" + Buffer.from(JSON.stringify({ uid: "u2", clientId: "c", scopes: [], exp: 9e9 })).toString("base64url") + "." + t.split(".")[1];
  await assert.rejects(p.verifyAccessToken(forged));
  const old = p.signAccess({ uid: "u1", clientId: "c", scopes: ["tts"], exp: 1 });
  await assert.rejects(p.verifyAccessToken(old));
});

test("refresh rotation and client binding", async () => {
  const p = mk();
  const { refresh_token } = await p.issue("u1", "c1", ["tts"]);
  await assert.rejects(p.exchangeRefreshToken(client("other"), refresh_token!));
  const next = await p.exchangeRefreshToken(client("c1"), refresh_token!);
  await assert.rejects(p.exchangeRefreshToken(client("c1"), refresh_token!));
  assert.ok(next.refresh_token && next.refresh_token !== refresh_token);
});

test("auth code is single use", async () => {
  const p = mk();
  await p.authorize(client("c1"), { redirectUri: "https://x.test/cb", codeChallenge: "ch", state: "s" }, { redirect: (u: string) => (p as any).lastUrl = u } as any);
  const id = new URL((p as any).lastUrl, "http://h").searchParams.get("req")!;
  const url = new URL(p.approveRequest(id, "u1")!);
  assert.equal(url.searchParams.get("state"), "s");
  const code = url.searchParams.get("code")!;
  assert.ok((await p.exchangeAuthorizationCode(client("c1"), code, undefined, "https://x.test/cb")).access_token);
  await assert.rejects(p.exchangeAuthorizationCode(client("c1"), code, undefined, "https://x.test/cb"));
  assert.equal(p.approveRequest(id, "u1"), undefined);
});
