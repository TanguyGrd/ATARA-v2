import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setupLab, openGateway, ownerKey, runAuthority, runSigner, labConfig } from '../experiments/offline-monero/lab.ts';
import { OfflineGateway, gatewayFiles, openCore } from '../experiments/offline-monero/gateway.ts';
import { GuardedDomain } from '../experiments/offline-monero/domain.ts';
import { FreshnessClient } from '../experiments/offline-monero/freshness/index.ts';
import { FakeMoneroWalletRpcAdapter } from '../experiments/offline-monero/adapter/index.ts';
import { callLocal } from '../experiments/offline-monero/ipc.ts';
import { verifyProof } from '../experiments/offline-monero/signer.ts';
import { code, payment, temp } from './support/fixtures.ts';

const request = () => { const now = Date.now(); return payment({ policyId: 'policy-offline', agentId: 'agent-offline', createdAt: now, expiresAt: now + 120_000 }); };
const errorCode = (expected: string) => (error: unknown) => !!error && typeof error === 'object' && 'code' in error && error.code === expected;
type Lab = { root: string; token: string; gw: OfflineGateway; stop: () => Promise<void> };
async function start(root: string): Promise<Lab> {
  const authority = await runAuthority(root);
  let signer: (() => Promise<void>) | undefined;
  try {
    signer = await runSigner(root);
    const gw = openGateway(root), token = readFileSync(join(root, 'public', 'agent.token'), 'utf8');
    let stopped = false;
    return { root, token, gw, stop: async () => { if (stopped) return; stopped = true; gw.close(); await signer!(); await authority(); } };
  } catch (error) { if (signer) await signer(); await authority(); throw error; }
}
async function pay(lab: Lab) {
  const prepared = await lab.gw.prepare(lab.token, request());
  await lab.gw.review(prepared.request.requestId, prepared.intentDigest, ownerKey(lab.root), true);
  const receipt = await lab.gw.execute(lab.token, prepared.request.requestId);
  assert.equal(receipt.status, 'pending');
  return { prepared, receipt };
}
const domains = ['gateway', 'signer', 'authority'] as const;
function snapshot(root: string): string {
  const destination = join(root, 'snapshots', randomUUID()); mkdirSync(destination, { recursive: true, mode: 0o700 });
  for (const domain of domains) cpSync(join(root, domain), join(destination, domain), { recursive: true });
  return destination;
}
function restore(root: string, source: string, selected: readonly typeof domains[number][]): void {
  for (const domain of selected) { const path = join(root, domain); assert.ok(path.startsWith(root)); rmSync(path, { recursive: true }); cpSync(join(source, domain), path, { recursive: true }); }
}
function gatewayWithSignerFault(root: string, sign: (grant: unknown) => Promise<unknown>): OfflineGateway {
  const config = labConfig(root), directory = join(root, 'gateway');
  const domain = new GuardedDomain(directory, gatewayFiles(directory), new FreshnessClient({
    socketPath: config.gatewayFreshSocket, walletId: config.walletId,
    key: Buffer.from(readFileSync(join(directory, 'fresh-gateway.key'), 'utf8'), 'hex'),
  }));
  return new OfflineGateway({ domain, store: openCore(directory), adapter: new FakeMoneroWalletRpcAdapter({ dbPath: join(directory, 'wallet.sqlite'), feeAtomic: '10' }),
    gatewayKey: Buffer.from(readFileSync(join(directory, 'gateway.key'), 'utf8'), 'hex'),
    proofPublicKey: readFileSync(join(directory, 'proof.pub'), 'utf8'), sign });
}

test('complete offline chain requires exact owner review, then reserves, signs, submits and blocks replay', async () => {
  const root = temp(); setupLab(root); const lab = await start(root);
  try {
    const prepared = await lab.gw.prepare(lab.token, request());
    assert.equal(prepared.feeAtomic, '10');
    assert.equal(prepared.requiredConfirmations, '10');
    await assert.rejects(lab.gw.execute(lab.token, prepared.request.requestId), code('HUMAN_APPROVAL_REQUIRED'));
    assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 0n);
    await assert.rejects(lab.gw.review(prepared.request.requestId, '0'.repeat(64), ownerKey(root), true), code('APPROVAL_DIGEST_MISMATCH'));
    await lab.gw.review(prepared.request.requestId, prepared.intentDigest, ownerKey(root), true);
    const receipt = await lab.gw.execute(lab.token, prepared.request.requestId);
    assert.equal(receipt.status, 'pending');
    assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 700n);
    assert.equal(lab.gw.adapter.getBalance().balance, '999390');
    const completed = await lab.gw.confirmFictitiously(prepared.request.requestId);
    assert.equal(completed.status, 'completed');
    assert.equal((await lab.gw.status(lab.token, prepared.request.requestId)).status, 'completed');
    await assert.rejects(lab.gw.execute(lab.token, prepared.request.requestId), code('EXECUTION_ALREADY_ATTEMPTED'));
    assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 700n);
    assert.equal(lab.gw.store.verifyAccounting().consistent, true);
  } finally { await lab.stop(); rmSync(root, { recursive: true, force: true }); }
});

test('owner refusal and fee excess never reserve or sign a payment', async () => {
  const root = temp(); setupLab(root); const lab = await start(root);
  try {
    await assert.rejects(lab.gw.prepare(lab.token, { ...request(), maxFeeAtomic: '9' }), code('FEE_LIMIT_EXCEEDED'));
    const prepared = await lab.gw.prepare(lab.token, request());
    await lab.gw.review(prepared.request.requestId, prepared.intentDigest, ownerKey(root), false);
    assert.equal((await lab.gw.status(lab.token, prepared.request.requestId)).status, 'failed');
    await assert.rejects(lab.gw.execute(lab.token, prepared.request.requestId), code('EXECUTION_ALREADY_ATTEMPTED'));
    assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 0n);
    assert.deepEqual(lab.gw.adapter.getTransfers(), { pending: [], out: [], failed: [] });
  } finally { await lab.stop(); rmSync(root, { recursive: true, force: true }); }
});

for (const selected of [['gateway'], ['signer'], ['authority']] as const) {
  test(`offline chain blocks after independent ${selected[0]} state restore`, async () => {
    const root = temp(); setupLab(root); const before = snapshot(root);
    let lab: Lab | undefined;
    try {
      lab = await start(root); const { prepared } = await pay(lab); await lab.stop(); lab = undefined;
      restore(root, before, selected);
      lab = await start(root);
      if (selected[0] === 'signer') {
        // The gateway domain is current, but the independently rewound signer
        // must fail before emitting any second proof. The new reserve stays held.
        const next = await lab.gw.prepare(lab.token, request());
        await lab.gw.review(next.request.requestId, next.intentDigest, ownerKey(root), true);
        await assert.rejects(lab.gw.execute(lab.token, next.request.requestId), errorCode('OFFLINE_OPERATION_BLOCKED'));
        assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 1400n);
        assert.equal(lab.gw.adapter.getBalance().balance, '999390');
      } else {
        await assert.rejects(lab.gw.status(lab.token, prepared.request.requestId), errorCode('FRESHNESS_DIVERGENCE'));
        await assert.rejects(lab.gw.prepare(lab.token, request()), errorCode('FRESHNESS_DIVERGENCE'));
      }
    } finally { if (lab) await lab.stop(); rmSync(root, { recursive: true, force: true }); }
  });
}

test('joint gateway signer authority restore is a demonstrated negative control, not a qualified root', async () => {
  const root = temp(); setupLab(root); const before = snapshot(root);
  let lab: Lab | undefined;
  try {
    lab = await start(root); const { prepared } = await pay(lab);
    assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 700n);
    await lab.stop(); lab = undefined; restore(root, before, domains); lab = await start(root);
    // This is the limitation the experiment must expose honestly: if every
    // restorable domain is rewound, none can distinguish the old coherent state.
    assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 0n);
    const replay = await lab.gw.prepare(lab.token, prepared.request);
    await lab.gw.review(replay.request.requestId, replay.intentDigest, ownerKey(root), true);
    assert.equal((await lab.gw.execute(lab.token, replay.request.requestId)).status, 'pending');
    assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 700n);
  } finally { if (lab) await lab.stop(); rmSync(root, { recursive: true, force: true }); }
});

test('actual gateway process crash after financial reservation blocks restart without resetting exposure', { timeout: 30_000 }, async t => {
  const root = temp(); setupLab(root); const authority = await runAuthority(root), signer = await runSigner(root);
  let gw: OfflineGateway | undefined;
  const child = fork(fileURLToPath(new URL('./support/offline-chain-crash-child.ts', import.meta.url)), [root], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let requestId: string | undefined, stderr = '';
  child.stderr?.on('data', chunk => { stderr += String(chunk); });
  child.on('message', message => { requestId = (message as { requestId: string }).requestId; });
  try {
    const status = await new Promise<number | null>((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
    assert.equal(status, 77, stderr); assert.ok(requestId);
    assert.equal(existsSync(join(root, 'gateway', 'operation.lock')), true);
    gw = openGateway(root); const token = readFileSync(join(root, 'public', 'agent.token'), 'utf8');
    assert.equal(gw.store.walletExposure().reservedAndSpent, 700n);
    assert.equal(gw.adapter.getBalance().balance, '1000000');
    await assert.rejects(gw.status(token, requestId), errorCode('FRESHNESS_DIVERGENCE'));
    await assert.rejects(gw.prepare(token, request()), code('DOMAIN_BUSY_OR_CRASHED'));
    assert.equal(gw.store.walletExposure().reservedAndSpent, 700n);
  } finally { gw?.close(); await signer(); await authority(); rmSync(root, { recursive: true, force: true }); }
});

test('preparation authenticates and binds the agent before querying the private wallet balance', async () => {
  const root = temp(); setupLab(root); const lab = await start(root);
  try {
    const tooLarge = { ...request(), amountAtomic: '1000001' };
    // Previously this revealed FAKE_INSUFFICIENT_UNLOCKED_BALANCE to anyone
    // who could reach the agent socket, even without a valid credential.
    await assert.rejects(lab.gw.prepare('A'.repeat(43), tooLarge), code('UNAUTHENTICATED'));
    await assert.rejects(lab.gw.prepare('A'.repeat(43), request()), code('UNAUTHENTICATED'));
    await assert.rejects(lab.gw.prepare(lab.token, { ...tooLarge, agentId: 'another-agent' }), code('AGENT_BINDING_MISMATCH'));
    await assert.rejects(lab.gw.status(lab.token, tooLarge.requestId), code('PAYMENT_NOT_FOUND'));
    assert.equal(lab.gw.store.walletExposure().reservedAndSpent, 0n);
    assert.equal(lab.gw.adapter.getBalance().balance, '1000000');
    assert.deepEqual(lab.gw.adapter.getTransfers(), { pending: [], out: [], failed: [] });
  } finally { await lab.stop(); rmSync(root, { recursive: true, force: true }); }
});

test('a real fake signer proof followed by response loss remains unknown and cannot be retried', async () => {
  const root = temp(); setupLab(root); const authority = await runAuthority(root), signer = await runSigner(root);
  let gw: OfflineGateway | undefined, proofReturned = false;
  try {
    const config = labConfig(root), token = readFileSync(join(root, 'public', 'agent.token'), 'utf8');
    gw = gatewayWithSignerFault(root, async grant => {
      const proof = await callLocal(config.signerSocket, '/sign', grant);
      // The isolated signer genuinely consumed the intention and generated an
      // authentic experimental proof before the transport loses its response.
      verifyProof(proof, (grant as { prepared: unknown }).prepared, readFileSync(join(root, 'gateway', 'proof.pub'), 'utf8'));
      proofReturned = true;
      throw new Error('injected signer response lost after proof');
    });
    const prepared = await gw.prepare(token, request());
    await gw.review(prepared.request.requestId, prepared.intentDigest, ownerKey(root), true);
    await assert.rejects(gw.execute(token, prepared.request.requestId), /injected signer response lost after proof/);
    assert.equal(proofReturned, true);
    assert.equal((await gw.status(token, prepared.request.requestId)).status, 'unknown');
    assert.equal(gw.store.walletExposure().reservedAndSpent, 700n);
    assert.equal(gw.adapter.getBalance().balance, '1000000');
    assert.deepEqual(gw.adapter.getTransfers(), { pending: [], out: [], failed: [] });
    await assert.rejects(gw.execute(token, prepared.request.requestId), code('EXECUTION_ALREADY_ATTEMPTED'));
    assert.equal(gw.store.walletExposure().reservedAndSpent, 700n);
  } finally { gw?.close(); await signer(); await authority(); rmSync(root, { recursive: true, force: true }); }
});

test('gateway checkpoint changed after a genuine signer proof blocks submission and retains exposure', async () => {
  const root = temp(); setupLab(root); const authority = await runAuthority(root), signer = await runSigner(root);
  let gw: OfflineGateway | undefined, proofReturned = false;
  try {
    const config = labConfig(root), token = readFileSync(join(root, 'public', 'agent.token'), 'utf8');
    gw = gatewayWithSignerFault(root, async grant => {
      const proof = await callLocal(config.signerSocket, '/sign', grant);
      verifyProof(proof, (grant as { prepared: unknown }).prepared, readFileSync(join(root, 'gateway', 'proof.pub'), 'utf8'));
      proofReturned = true;
      // A different, authenticated operation advances the real gateway domain
      // after the signer proof but before the originally authorized submission.
      await gw!.prepare(token, request());
      return proof;
    });
    const prepared = await gw.prepare(token, request());
    await gw.review(prepared.request.requestId, prepared.intentDigest, ownerKey(root), true);
    await assert.rejects(gw.execute(token, prepared.request.requestId), code('AUTHORIZATION_STATE_CHANGED'));
    assert.equal(proofReturned, true);
    assert.equal((await gw.status(token, prepared.request.requestId)).status, 'unknown');
    assert.equal(gw.store.walletExposure().reservedAndSpent, 700n);
    assert.equal(gw.adapter.getBalance().balance, '1000000');
    assert.deepEqual(gw.adapter.getTransfers(), { pending: [], out: [], failed: [] });
    await assert.rejects(gw.execute(token, prepared.request.requestId), code('EXECUTION_ALREADY_ATTEMPTED'));
    assert.equal(gw.store.walletExposure().reservedAndSpent, 700n);
  } finally { gw?.close(); await signer(); await authority(); rmSync(root, { recursive: true, force: true }); }
});
