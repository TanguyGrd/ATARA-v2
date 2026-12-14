import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMvpApp } from "../server.mjs";

const adminCode = "test-only-admin-access-code-2026";
const recipient = "0x1111111111111111111111111111111111111111";
const wrongRecipient = "0x2222222222222222222222222222222222222222";

async function start(path) {
  const app = await createMvpApp({ dataFile: path, adminCode });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const { port } = app.server.address();
  return {
    app,
    base: "http://127.0.0.1:" + port,
    close: () => new Promise(resolve => app.server.close(resolve)),
  };
}
async function request(base, path, { method = "GET", body, token, origin } = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
async function ownerSession(base) {
  const login = await request(base, "/api/auth/login", { method: "POST", body: { code: adminCode } });
  assert.equal(login.status, 200);
  return login.body.token;
}
async function createAgent(base, owner, name, overrides = {}) {
  return request(base, "/api/agents", { method: "POST", token: owner,
    body: {
      name, recipient, budget: "10", perPayment: "4", approvalAbove: "2",
      expiresAt: new Date(Date.now() + 3 * 86400000).toISOString(), ...overrides,
    },
  });
}
async function payment(base, token, key, amount, to = recipient) {
  return request(base, "/v1/payments", {
    method: "POST", token,
    body: { recipient: to, amount, idempotencyKey: key },
  });
}
test("Owner + external agent end-to-end: limits, approvals, revoke, persistence", async t => {
  const dir = await mkdtemp(join(tmpdir(), "atara-lab-test-"));
  const file = join(dir, "state.json");
  let srv = await start(file);
  t.after(async () => { await srv.close(); await rm(dir, { recursive: true, force: true }); });
  const base = srv.base;

  assert.equal((await request(base, "/api/dashboard")).status, 401, "Owner dashboard must require auth");
  assert.equal((await request(base, "/api/auth/login", { method: "POST", body: { code: "wrong" } })).status, 401);
  assert.equal((await request(base, "/api/dashboard", { origin: "https://evil.example" })).status, 403);
  const owner = await ownerSession(base);
  const empty = await request(base, "/api/dashboard", { token: owner });
  assert.equal(empty.body.summary.totalAgents, 0);

  const created = await createAgent(base, owner, "Agent de recherche");
  assert.equal(created.status, 201);
  assert.equal(created.body.agent.enforcement, "server_only_demo");
  const agentId = created.body.agent.id;
  const agentToken = created.body.agentToken;
  assert.match(agentToken, /^[a-f0-9]{64}$/);
  assert.equal((await request(base, "/v1/permissions", { token: owner })).status, 401,
    "Owner token must not work as agent token");
  const allowed = await request(base, "/v1/permissions", { token: agentToken });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.onChain, false);
  assert.equal(allowed.body.available, "10");

  const accepted = await payment(base, agentToken, "purchase-0001", "2");
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.request.status, "accepted");
  assert.equal(accepted.body.fundsTransferred, false);
  assert.equal(accepted.body.request.transactionHash, null);
  const replay = await payment(base, agentToken, "purchase-0001", "2");
  assert.equal(replay.body.request.id, accepted.body.request.id, "Idempotency must prevent double spend");
  assert.equal((await payment(base, agentToken, "purchase-0001", "3")).status, 409,
    "Idempotency cannot be reused for changed amount");
  const pending = await payment(base, agentToken, "purchase-0002", "3");
  assert.equal(pending.status, 202);
  assert.equal(pending.body.request.status, "pending");
  const beforeApproval = await request(base, "/api/dashboard", { token: owner });
  assert.equal(beforeApproval.body.agents[0].spent, "2");
  assert.equal(beforeApproval.body.agents[0].pending, "3");
  const approved = await request(base, "/api/requests/" + pending.body.request.id + "/approve", {
    method: "POST", token: owner,
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.request.status, "accepted");
  assert.equal((await request(base, "/api/requests/" + pending.body.request.id + "/approve",
    { method: "POST", token: owner })).status, 409, "Cannot approve twice");

  assert.equal((await payment(base, agentToken, "purchase-0003", "4.000001")).status, 403,
    "Server enforces per-payment limit");
  const pending2 = await payment(base, agentToken, "purchase-0004", "4");
  assert.equal(pending2.status, 202);
  assert.equal((await payment(base, agentToken, "purchase-0005", "2")).body.request.reason,
    "budget_exceeded", "Pending payments reserve total budget");
  const rejected = await request(base, "/api/requests/" + pending2.body.request.id + "/reject",
    { method: "POST", token: owner });
  assert.equal(rejected.body.request.reason, "human_rejected");
  assert.equal((await payment(base, agentToken, "purchase-0006", "1", wrongRecipient)).body.request.reason,
    "recipient_not_allowed");

  const revoke = await request(base, "/api/agents/" + agentId + "/revoke", { method: "POST", token: owner });
  assert.equal(revoke.status, 200);
  assert.equal(revoke.body.onChainRevocation, false);
  assert.equal((await payment(base, agentToken, "purchase-0007", "1")).status, 401,
    "Revoked agent token must not authorize any further requests");
  assert.equal((await request(base, "/v1/permissions", { token: agentToken })).status, 401,
    "Revoked token must not disclose permissions");
  const overview = await request(base, "/api/dashboard", { token: owner });
  assert.equal(overview.body.agents[0].spent, "5");
  assert.equal(overview.body.agents[0].status, "revoked");
  assert.equal(overview.body.summary.activeAgents, 0);
  const disk = JSON.parse(await readFile(file, "utf8"));
  assert.ok(disk.agents[0].tokenHash);
  assert.equal(Object.values(disk.agents[0]).includes(agentToken), false, "Agent secret must never persist raw");

  await srv.close();
  srv = await start(file);
  const ownerAgain = await ownerSession(srv.base);
  const persisted = await request(srv.base, "/api/dashboard", { token: ownerAgain });
  assert.equal(persisted.body.agents[0].spent, "5");
  assert.equal(persisted.body.agents[0].status, "revoked");
  assert.equal(persisted.body.requests.length, 6);
});
test("Parallel agent requests never exceed cumulative authorized amount", async t => {
  const dir = await mkdtemp(join(tmpdir(), "atara-lab-race-"));
  const srv = await start(join(dir, "state.json"));
  t.after(async () => { await srv.close(); await rm(dir, { recursive: true, force: true }); });
  const owner = await ownerSession(srv.base);
  const created = await createAgent(srv.base, owner, "Concurrent Agent", {
    budget: "5", perPayment: "1", approvalAbove: "",
  });
  const token = created.body.agentToken;
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    payment(srv.base, token, "concurrent-00" + i, "1")));
  assert.equal(results.filter(x => x.status === 200).length, 5);
  assert.equal(results.filter(x => x.status === 403).length, 7);
  const dashboard = await request(srv.base, "/api/dashboard", { token: owner });
  assert.equal(dashboard.body.agents[0].spent, "5");
  assert.equal(dashboard.body.agents[0].available, "0");
});
test("Input validation, expiry, CSP, and no blockchain writes", async t => {
  const dir = await mkdtemp(join(tmpdir(), "atara-lab-input-"));
  const srv = await start(join(dir, "state.json"));
  t.after(async () => { await srv.close(); await rm(dir, { recursive: true, force: true }); });
  const owner = await ownerSession(srv.base);
  const malformed = await createAgent(srv.base, owner, "Bad", { budget: "1e9" });
  assert.equal(malformed.status, 400);
  assert.equal((await createAgent(srv.base, owner, "Bad", { recipient: "hello" })).status, 400);
  assert.equal((await createAgent(srv.base, owner, "Bad", {
    expiresAt: new Date(Date.now() - 5000).toISOString(),
  })).status, 400);
  const response = await fetch(srv.base + "/");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal((await request(srv.base, "/healthz")).body.blockchain, false);
});

async function localLab(t) {
  const dir = await mkdtemp(join(tmpdir(), "atara-lab-commit-"));
  const file = join(dir, "state.json");
  const srv = await start(file);
  t.after(async () => {
    await srv.close();
    await rm(dir, { recursive: true, force: true });
  });
  const owner = await ownerSession(srv.base);
  const dashboard = async () => (await request(srv.base, "/api/dashboard", { token: owner })).body;
  return { ...srv, owner, dashboard, dir, file };
}

test("A failed first save cannot publish an agent or leak a temporary file", async t => {
  const { dir, file, base, owner, dashboard } = await localLab(t);
  await mkdir(file); // A file cannot replace a directory, even with elevated access.
  const failed = await createAgent(base, owner, "Uncommitted");
  assert.equal(failed.status, 500);
  assert.equal((await dashboard()).agents.length, 0);
  assert.equal(failed.body.error, "server_error");
  assert.deepEqual(await readdir(dir), ["state.json"]);
  await rmdir(file);
  assert.equal((await createAgent(base, owner, "Committed")).status, 201);
  const disk = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(disk.agents.map(a => a.name), ["Committed"]);
});

test("Failed payments, decisions and revocations preserve the last committed budget across restart", async t => {
  const { base, owner, dashboard, dir, file, close } = await localLab(t);
  const created = await createAgent(base, owner, "Budget", { budget: "4" });
  const { agentToken, agent } = created.body;
  const post = path => request(base, path, { method: "POST", token: owner });
  async function failSave(action) {
    const before = await dashboard();
    await rename(file, file + ".backup");
    await mkdir(file);
    try {
      assert.equal((await action()).status, 500);
      assert.deepEqual(await dashboard(), before);
      assert.equal((await request(base, "/v1/permissions", { token: agentToken })).body.available,
        before.agents[0].available);
      assert.deepEqual((await readdir(dir)).sort(), ["state.json", "state.json.backup"]);
    } finally {
      await rmdir(file);
      await rename(file + ".backup", file);
    }
  }

  await failSave(() => payment(base, agentToken, "failed-auto", "1"));
  const reserve = () => payment(base, agentToken, "reserve-once", "3.999999");
  await failSave(reserve);
  const [first, replay] = await Promise.all([reserve(), reserve()]);
  assert.equal(first.status, 202);
  assert.equal(first.body.request.id, replay.body.request.id);
  const path = "/api/requests/" + first.body.request.id;
  await failSave(() => post(path + "/approve"));
  await failSave(() => post(path + "/reject"));
  await failSave(() => post("/api/agents/" + agent.id + "/revoke"));
  assert.equal((await post(path + "/approve")).body.request.status, "accepted");
  assert.equal((await payment(base, agentToken, "reserve-once", "1")).status, 409);
  const last = await payment(base, agentToken, "last-unit", "0.000001");
  assert.equal(last.status, 200);
  assert.equal(last.body.request.transactionHash, null);
  const final = await dashboard();
  assert.equal(final.requests.length, 2);
  assert.equal(final.agents[0].spent, "4");
  assert.equal(final.agents[0].available, "0");
  await close();
  const restarted = await start(file);
  t.after(restarted.close);
  const token = await ownerSession(restarted.base);
  assert.deepEqual((await request(restarted.base, "/api/dashboard", { token })).body, final);
  assert.equal((await payment(restarted.base, agentToken, "last-unit", "0.000001")).body.request.id,
    last.body.request.id);
});

test("Concurrent approvals consume each reservation once down to the last micro-unit", async t => {
  const { base, owner, dashboard } = await localLab(t);
  const { agentToken } = (await createAgent(base, owner, "Exact", { budget: "5" })).body;
  const pending = await Promise.all([
    payment(base, agentToken, "first-hold", "2.000001"),
    payment(base, agentToken, "second-hold", "2.999999"),
  ]);
  assert.deepEqual(pending.map(r => r.status), [202, 202]);
  assert.equal((await dashboard()).agents[0].pending, "5");
  const excess = await payment(base, agentToken, "over-limit", "0.000001");
  assert.equal(excess.body.request.reason, "budget_exceeded");
  const approve = r => request(base, "/api/requests/" + r.body.request.id + "/approve",
    { method: "POST", token: owner });
  const decisions = await Promise.all([approve(pending[0]), approve(pending[1]), approve(pending[0])]);
  assert.deepEqual(decisions.map(r => r.status).sort(), [200, 200, 409]);
  const final = await dashboard();
  assert.equal(final.summary.spent, "5");
  assert.equal(final.agents[0].pending, "0");
  assert.equal(final.agents[0].available, "0");
});

test("A payment still reading its body must honor a completed revocation", async t => {
  const { app, base, owner, dashboard } = await localLab(t);
  const { agentToken, agent } = (await createAgent(base, owner, "Revoke")).body;
  const arrived = once(app.server, "request");
  const req = httpRequest(base + "/v1/payments", {
    method: "POST", headers: { Authorization: "Bearer " + agentToken, "Content-Type": "application/json" },
  });
  t.after(() => req.destroy());
  const response = once(req, "response");
  req.write("{");
  await arrived;
  const revoke = await request(base, "/api/agents/" + agent.id + "/revoke", { method: "POST", token: owner });
  assert.equal(revoke.status, 200);
  req.end(JSON.stringify({ recipient, amount: "1", idempotencyKey: "in-flight" }).slice(1));
  const [res] = await response;
  res.resume();
  assert.equal(res.statusCode, 401);
  assert.equal((await dashboard()).requests.length, 0);
});

test("Expiry invalidates an agent and prevents approval of its pending payment", async t => {
  const { base, owner, dashboard } = await localLab(t);
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  const created = await createAgent(base, owner, "Expiring", { expiresAt: new Date(now + 1000).toISOString() });
  const pending = await payment(base, created.body.agentToken, "needs-owner", "3");
  assert.equal(pending.status, 202);
  t.mock.timers.tick(1000);
  assert.equal((await payment(base, created.body.agentToken, "needs-owner", "3")).status, 401);
  const result = await request(base, "/api/requests/" + pending.body.request.id + "/approve",
    { method: "POST", token: owner });
  assert.equal(result.body.request.status, "rejected");
  assert.equal(result.body.request.reason, "revoked_or_expired");
  assert.equal((await dashboard()).summary.spent, "0");
});
