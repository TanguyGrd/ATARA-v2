// ADVERSARIAL POC — NOT part of the official test suite.
//
// Hypothesis: PaymentStore#approve() does `INSERT INTO approvals(digest,...)`
// with digest as PRIMARY KEY. If the owner (or a script/alias/fat-fingered
// double invocation) calls `approve` twice on the same not-yet-consumed
// request, does the store raise a controlled PaymentError (as every other
// caller-facing failure in this codebase does), or does it let a raw
// node:sqlite constraint-violation exception escape — which would be an
// error-handling inconsistency (and, for the admin CLI, an unfriendly crash)
// rather than a fund-safety issue (the agent-facing gateway never calls
// approve, so this cannot be triggered remotely).
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../packages/agent-payment-security/src/store.ts';
import { paymentDigest } from '../../packages/privacy-infrastructure/src/index.ts';
import { PaymentError } from '../../packages/protocol/src/index.ts';
import type { PaymentRequest } from '../../packages/protocol/src/index.ts';

const now = Date.now();
const dir = mkdtempSync(join(resolve('work'), 'poc-double-approve-'));
const token = randomBytes(32).toString('base64url');

const store = new PaymentStore(join(dir, 'state'));
store.registerAgent('agent-dblapprove', token);
store.installPolicy({
  id: 'policy-dblapprove', agentId: 'agent-dblapprove', network: 'monero-stagenet', asset: 'XMR',
  recipients: ['mock:merchant'], startsAt: now - 1000, expiresAt: now + 3_600_000,
  maxPerPaymentAtomic: '1000', maxTotalAtomic: '1000', maxDailyAtomic: '1000',
  humanApprovalAboveAtomic: '0',
});

const p: PaymentRequest = {
  version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: 'policy-dblapprove',
  agentId: 'agent-dblapprove', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
  recipient: 'mock:merchant', amountAtomic: '900', maxFeeAtomic: '100',
  createdAt: now, expiresAt: now + 120_000,
};
const digest = paymentDigest(p);

console.log('First approve() call:');
store.approve(p, digest, now);
console.log('  OK.');

console.log('Second approve() call on the SAME not-yet-consumed request:');
try {
  store.approve(p, digest, now);
  console.log('  Unexpectedly succeeded (idempotent) — no crash, but double-row semantics should be reviewed.');
} catch (error) {
  if (error instanceof PaymentError) {
    console.log(`  Clean PaymentError: ${error.code} (status ${error.status}) — consistent error handling.`);
  } else {
    console.log('  *** RAW, UNHANDLED ERROR ESCAPED (not a PaymentError) ***');
    console.log('  constructor:', (error as Error)?.constructor?.name);
    console.log('  message:', (error as Error)?.message);
  }
}

store.close();
rmSync(dir, { recursive: true, force: true });
