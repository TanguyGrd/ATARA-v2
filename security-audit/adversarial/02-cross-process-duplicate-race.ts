// ADVERSARIAL POC — NOT part of the official test suite.
//
// tests/durability.test.ts's "independent processes cannot overspend a
// shared budget" forks 6 processes but gives each a DIFFERENT payment
// (payment() is called once per process, producing distinct requestId/
// paymentId/nonce). It proves the TOTAL_LIMIT race is safe, but it does not
// prove what happens when many independent OS processes race on the EXACT
// SAME requestId/paymentId/nonce at once — the real double-spend shape
// (e.g. a retried webhook, a buggy orchestrator firing the same intent
// twice, or an attacker replaying a captured request concurrently instead
// of sequentially). This script closes that gap: one identical payment,
// fired from N independent processes at the same instant.
import { fork } from 'node:child_process';
import type { ChildProcess, Serializable } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PaymentStore } from '../../packages/agent-payment-security/src/store.ts';
import type { PaymentRequest } from '../../packages/protocol/src/index.ts';

const CHILD = fileURLToPath(new URL('../../tests/support/reserve-child.ts', import.meta.url));
const N = 25;

function child(): Promise<ChildProcess> {
  return new Promise((resolvePromise, reject) => {
    const proc = fork(CHILD, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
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
const dir = mkdtempSync(join(resolve('work'), 'poc-dup-race-'));
const stateDir = join(dir, 'state');
const token = randomBytes(32).toString('base64url');

const store = new PaymentStore(stateDir);
store.registerAgent('agent-race', token);
store.installPolicy({
  id: 'policy-race',
  agentId: 'agent-race',
  network: 'monero-stagenet',
  asset: 'XMR',
  recipients: ['mock:merchant'],
  startsAt: now - 1000,
  expiresAt: now + 3_600_000,
  maxPerPaymentAtomic: '1000',
  maxTotalAtomic: '1000000',
  maxDailyAtomic: '1000000',
  humanApprovalAboveAtomic: '1000',
});
store.close(); // children open their own handle to the same file

const identicalPayment: PaymentRequest = Object.freeze({
  version: 1,
  requestId: randomUUID(),
  paymentId: randomUUID(),
  policyId: 'policy-race',
  agentId: 'agent-race',
  nonce: randomUUID(),
  network: 'monero-stagenet',
  asset: 'XMR',
  recipient: 'mock:merchant',
  amountAtomic: '600',
  maxFeeAtomic: '100',
  createdAt: now,
  expiresAt: now + 120_000,
});

console.log(`Racing ${N} independent processes on the IDENTICAL request/payment/nonce...`);
const processes = await Promise.all(Array.from({ length: N }, () => child()));
const outcomes = await Promise.all(
  processes.map(p => run(p, { dir: stateDir, token, payment: identicalPayment, now })),
);

const reserved = outcomes.filter(v => v === 'reserved').length;
const duplicate = outcomes.filter(v => v === 'DUPLICATE_PAYMENT').length;
const other = outcomes.filter(v => v !== 'reserved' && v !== 'DUPLICATE_PAYMENT');

console.log(`reserved=${reserved} DUPLICATE_PAYMENT=${duplicate} other=${JSON.stringify(other)}`);
if (reserved === 1 && duplicate === N - 1) {
  console.log('PASS: exactly one reservation won the race; no double-spend under true cross-process concurrency.');
} else {
  console.log('*** FAIL: unexpected outcome distribution — possible double-reservation or race bug. ***');
}

rmSync(dir, { recursive: true, force: true });
