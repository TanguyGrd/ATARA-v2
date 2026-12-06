import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createMvpApp } from "../server.mjs";

const adminCode = "this-is-the-local-test-admin-code";
const recipient = "0x1111111111111111111111111111111111111111";

async function api(url, path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(url + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

async function signIn(url, wallet, chainId = 84532) {
  const challenge = await api(url, "/api/auth/wallet/challenge", {
    method: "POST", body: { address: wallet.address, chainId },
  });
  assert.equal(challenge.status, 200);
  assert.match(challenge.data.message, /wants you to sign in with your Ethereum account/);
  assert.match(challenge.data.message, /Chain ID: 84532/);
  const signature = await wallet.signMessage({ message: challenge.data.message });
  const verify = await api(url, "/api/auth/wallet/verify", {
    method: "POST", body: { nonce: challenge.data.nonce, signature },
  });
  assert.equal(verify.status, 200);
  assert.equal(verify.data.wallet.toLowerCase(), wallet.address.toLowerCase());
  assert.equal(verify.data.onChainPermissionGranted, false);
  return { token: verify.data.token, challenge: challenge.data, signature };
}

async function agent(url, token, name) {
  return api(url, "/api/agents", {
    method: "POST", token,
    body: {
      name,
      budget: "10",
      perPayment: "4",
      approvalAbove: "1",
      recipient,
      expiresAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
    },
  });
}

test("EIP-4361 wallet login: signed challenge, replay rejection, different signer rejection", async t => {
  const root = await mkdtemp(join(tmpdir(), "atara-wallet-auth-"));
  const app = await createMvpApp({ dataFile: join(root, "state.json"), adminCode });
  await new Promise(ok => app.server.listen(0, "127.0.0.1", ok));
  const url = "http://127.0.0.1:" + app.server.address().port;
  t.after(async () => {
    await new Promise(ok => app.server.close(ok));
    await rm(root, { recursive: true, force: true });
  });
  const walletA = privateKeyToAccount(generatePrivateKey());
  const walletB = privateKeyToAccount(generatePrivateKey());
  const a = await signIn(url, walletA);
  assert.equal((await api(url, "/api/dashboard", { token: a.token })).status, 200);
  const replay = await api(url, "/api/auth/wallet/verify", {
    method: "POST", body: { nonce: a.challenge.nonce, signature: a.signature },
  });
  assert.equal(replay.status, 401, "One-time challenge must prevent replay");

  const wrong = await api(url, "/api/auth/wallet/challenge", {
    method: "POST", body: { address: walletA.address, chainId: 84532 },
  });
  assert.equal(wrong.status, 200);
  const signedByB = await walletB.signMessage({ message: wrong.data.message });
  assert.equal((await api(url, "/api/auth/wallet/verify", {
    method: "POST", body: { nonce: wrong.data.nonce, signature: signedByB },
  })).status, 401, "Incorrect signer must be refused");
  assert.equal((await api(url, "/api/auth/wallet/verify", {
    method: "POST", body: { nonce: wrong.data.nonce,
      signature: await walletA.signMessage({ message: wrong.data.message }) },
  })).status, 401, "Even after invalid signature, nonce must remain consumed");

  assert.equal((await api(url, "/api/auth/wallet/challenge", {
    method: "POST", body: { address: walletA.address, chainId: 0 },
  })).status, 400, "Chain ID 0 must fail");
  assert.equal((await api(url, "/api/auth/wallet/challenge", {
    method: "POST", body: { address: "0x123", chainId: 84532 },
  })).status, 400, "Bad address must fail");
});

test("BYOW: EOA wallet A and wallet B cannot see, approve, or revoke each other's agents", async t => {
  const root = await mkdtemp(join(tmpdir(), "atara-wallet-isolation-"));
  const app = await createMvpApp({ dataFile: join(root, "state.json"), adminCode });
  await new Promise(ok => app.server.listen(0, "127.0.0.1", ok));
  const url = "http://127.0.0.1:" + app.server.address().port;
  t.after(async () => {
    await new Promise(ok => app.server.close(ok));
    await rm(root, { recursive: true, force: true });
  });
  const walletA = privateKeyToAccount(generatePrivateKey());
  const walletB = privateKeyToAccount(generatePrivateKey());
  const a = await signIn(url, walletA);
  const b = await signIn(url, walletB);
  const local = await api(url, "/api/auth/login", { method: "POST", body: { code: adminCode } });
  assert.equal(local.status, 200);

  const ownerAgent = await agent(url, a.token, "Wallet A only");
  assert.equal(ownerAgent.status, 201);
  const { id: agentId } = ownerAgent.data.agent;
  const agentToken = ownerAgent.data.agentToken;
  const agentPayment = await api(url, "/v1/payments", {
    method: "POST", token: agentToken,
    body: { recipient, amount: "2", idempotencyKey: "byow-payment-1" },
  });
  assert.equal(agentPayment.status, 202);
  const requestId = agentPayment.data.request.id;
  assert.equal((await api(url, "/api/dashboard", { token: a.token })).data.agents.length, 1);
  const walletBDashboard = await api(url, "/api/dashboard", { token: b.token });
  assert.equal(walletBDashboard.data.agents.length, 0);
  assert.equal(walletBDashboard.data.requests.length, 0);
  const localDashboard = await api(url, "/api/dashboard", { token: local.data.token });
  assert.equal(localDashboard.data.agents.length, 0, "Local code can't see wallet-owned records");

  for (const foreignToken of [b.token, local.data.token]) {
    assert.equal((await api(url, "/api/agents/" + agentId + "/revoke",
      { method: "POST", token: foreignToken })).status, 404);
    assert.equal((await api(url, "/api/requests/" + requestId + "/approve",
      { method: "POST", token: foreignToken })).status, 404);
  }
  const accepted = await api(url, "/api/requests/" + requestId + "/approve",
    { method: "POST", token: a.token });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.request.status, "accepted");
  const revoke = await api(url, "/api/agents/" + agentId + "/revoke",
    { method: "POST", token: a.token });
  assert.equal(revoke.status, 200);
  assert.equal((await api(url, "/v1/permissions", { token: agentToken })).status, 401);
});
