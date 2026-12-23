import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import express from "express";
import { Agent, Dispatcher, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { asyncRoute } from "./asyncRoute.ts";
import { installOutboundGuard } from "./netSafety.ts";

let server: http.Server;
let port: number;
let hits = 0;

before(async () => {
  const app = express();
  app.get("/boom", asyncRoute(async () => { throw new Error("ENOSPC"); }));
  app.get("/redirect", (_req, res) => res.redirect(`http://127.0.0.1:${port}/secret`));
  app.use((_req, res) => { hits++; res.send("internal"); });
  app.use(((_err, _req, res, _next) => { res.status(500).end(); }) as express.ErrorRequestHandler);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", r); });
  port = (server.address() as AddressInfo).port;
});

after(() => { server.closeAllConnections(); server.close(); });

test("a rejected async route becomes an error response instead of killing the process", async () => {
  const status = await new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port, path: "/boom" }, (r) => { r.resume(); resolve(r.statusCode); }).on("error", reject));
  assert.equal(status, 500);
});

test("outbound guard blocks private IP literals and names", async () => {
  installOutboundGuard();
  for (const host of ["127.0.0.1", "[::1]", "[::ffff:127.0.0.1]", "2130706433", "localhost", "192.168.0.1", "169.254.169.254"]) {
    await assert.rejects(fetch(`http://${host}:${port}/`), (e: any) => /no permitida/.test(e.cause?.message), host);
  }
  assert.equal(hits, 0);
});

test("outbound guard blocks a public host that redirects to a private IP", async () => {
  installOutboundGuard();
  const guarded = getGlobalDispatcher();
  const direct = new Agent();
  // Only the "public" first hop is served locally; the redirect goes through the real guard.
  class FakePublicHost extends Dispatcher {
    dispatch(opts: any, handler: any) {
      return String(opts.origin) === "http://public.test" ? direct.dispatch({ ...opts, origin: `http://127.0.0.1:${port}` }, handler) : guarded.dispatch(opts, handler);
    }
  }
  setGlobalDispatcher(new FakePublicHost());
  assert.equal((await fetch("http://public.test/redirect", { redirect: "manual" })).status, 302);
  await assert.rejects(fetch("http://public.test/redirect"), (e: any) => /no permitida/.test(e.cause?.message));
  assert.equal(hits, 0);
  await direct.destroy();
});
