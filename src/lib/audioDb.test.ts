import assert from "node:assert/strict";
import { test } from "node:test";
import { saveAudioTake } from "./audioDb.ts";

// Minimal IndexedDB: the put always succeeds, then the transaction ends as told.
function fakeIndexedDb(end: "oncomplete" | "onabort") {
  const tx: any = { error: new Error("QuotaExceededError") };
  tx.objectStore = () => ({
    put: () => {
      const request: any = {};
      setTimeout(() => { request.onsuccess?.(); tx[end]?.(); });
      return request;
    },
  });
  const open: any = { result: { transaction: () => tx } };
  (globalThis as any).indexedDB = { open: () => { setTimeout(() => open.onsuccess()); return open; } };
}

test("saveAudioTake resolves on commit and rejects if the commit aborts", async () => {
  const take = { id: "t", ownerId: "u" } as any;
  fakeIndexedDb("oncomplete");
  await saveAudioTake(take);
  fakeIndexedDb("onabort");
  await assert.rejects(saveAudioTake(take), /QuotaExceeded/);
});
