import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLabStore } from "../state-store.mjs";

test("Readers and the next writer never see a partially mutated, aborted draft", async t => {
  const dir = await mkdtemp(join(tmpdir(), "atara-store-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "state.json");
  const store = await openLabStore(file);
  await store.writeTransaction(db => db.requests.push({ id: "original", status: "pending" }));
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const first = store.writeTransaction(async db => {
    db.requests[0].status = "accepted";
    started.resolve();
    await finish.promise;
    throw new Error("cancelled");
  });
  await started.promise;
  const second = store.writeTransaction(db => {
    assert.equal(db.requests[0].status, "pending");
    db.requests.push({ id: "next", status: "accepted" });
  });
  assert.equal(store.state.requests[0].status, "pending");
  assert.equal((await openLabStore(file)).state.requests[0].status, "pending");
  finish.resolve();
  await assert.rejects(first, /cancelled/);
  await second;
  assert.deepEqual((await openLabStore(file)).state.requests, [
    { id: "original", status: "pending" }, { id: "next", status: "accepted" },
  ]);
});
