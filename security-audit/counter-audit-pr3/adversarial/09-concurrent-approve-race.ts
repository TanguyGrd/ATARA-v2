// ADVERSARIAL POC — NOT part of the official test suite.
//
// tests/security-fixes.test.ts proves double-approve is rejected with a
// clean APPROVAL_ALREADY_PENDING (409) in a single process, sequentially.
// It does not prove the ON CONFLICT(digest) DO NOTHING fix stays race-free
// when the SAME digest is approved from many independent OS processes at
// the same instant — the same upgrade in rigor this counter-audit's
// cross-process duplicate-payment test (02) applied to the original
// DUPLICATE_PAYMENT guarantee. This script does that for SA-04's fix.
import { fork } from 'node:child_process';
import type { ChildProcess, Serializable } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { paymentDigest } from '../../../packages/privacy-infrastructure/src/index.ts';
import type { PaymentRequest } from '../../../packages/protocol/src/index.ts';

const APPROVE_CHILD = fileURLToPath(new URL('./support/approve-child.ts', import.meta.url));
const N = 20;

function child(): Promise<ChildProcess> {
  return new Promise((resolvePromise, reject) => {
    const proc = fork(APPROVE_CHILD, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    proc.once('message', () => resolvePromise(proc));
    proc.once('error', reject);
    proc.once('exit', () => reject(new Error('child exited before ready')));
  });
}
function run(proc: ChildProcess, message: Serializable): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    let result: string | undefined;
    proc.once('message', (value: { result: string }) => { result = value.result; });
    proc.once('error', reject);
    proc.once('exit', exit => (exit === 0 && result ? resolvePromise(result) : reject(new Error('child failed'))));
    proc.send(message);
  });
}

const now = Date.now();
mkdirSync(resolve('work'), { recursive: true });
const dir = mkdtempSync(join(resolve('work'), 'poc-approve-race-'));
const stateDir = join(dir, 'state');
const token = randomBytes(32).toString('base64url');

const store = new PaymentStore(stateDir);
store.registerAgent('agent-approverace', token);
store.setAgentLimit('agent-approverace', '1000');
store.installPolicy({
  id: 'policy-approverace', agentId: 'agent-approverace', network: 'monero-stagenet', asset: 'XMR',
  recipients: ['mock:merchant'], startsAt: now - 1000, expiresAt: now + 3_600_000,
  maxPerPaymentAtomic: '1000', maxTotalAtomic: '1000', maxDailyAtomic: '1000', humanApprovalAboveAtomic: '0',
});
store.close();

const identicalPayment: PaymentRequest = Object.freeze({
  version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: 'policy-approverace',
  agentId: 'agent-approverace', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
  recipient: 'mock:merchant', amountAtomic: '900', maxFeeAtomic: '100', createdAt: now, expiresAt: now + 120_000,
});
const digest = paymentDigest(identicalPayment);
const payloadFile = join(dir, 'payload.json');
writeFileSync(payloadFile, JSON.stringify(identicalPayment));

console.log(`Racing ${N} independent owner-CLI-equivalent processes all approving the SAME digest at once...`);
const processes = await Promise.all(Array.from({ length: N }, () => child()));
const outcomes = await Promise.all(
  processes.map(p => run(p, { dir: stateDir, payloadFile, digest, now })),
);

const ok = outcomes.filter(v => v === 'OK').length;
const pending = outcomes.filter(v => v === 'APPROVAL_ALREADY_PENDING').length;
const other = outcomes.filter(v => v !== 'OK' && v !== 'APPROVAL_ALREADY_PENDING');

console.log(`OK=${ok} APPROVAL_ALREADY_PENDING=${pending} other=${JSON.stringify(other)}`);
if (ok === 1 && pending === N - 1 && other.length === 0) {
  console.log('PASS: exactly one approval won the race; every other concurrent process got the clean 409, no raw SQLite error.');
} else {
  console.log('*** FAIL: unexpected outcome — possible race bug or a raw error leaking under concurrency. ***');
}

rmSync(dir, { recursive: true, force: true });
