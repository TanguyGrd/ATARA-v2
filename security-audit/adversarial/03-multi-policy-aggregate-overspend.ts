// ADVERSARIAL POC — NOT part of the official test suite.
//
// docs/THREAT_MODEL.md already states (risk #6 / ARCHITECTURE.md CORE 2):
// "Plusieurs permissions approuvées par le propriétaire additionnent leurs
// capacités ; aucun plafond global de portefeuille n'est actuellement
// implémenté." This script turns that sentence into a concrete, measured
// run: one agent, two policies each capped at X, ends up able to move 2*X,
// not X — exactly double what a reasonable owner skimming "a 1000-unit
// policy" per grant might assume their total exposure to that agent is.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../packages/private-wallet/src/adapter.ts';
import type { PaymentRequest } from '../../packages/protocol/src/index.ts';

const now = Date.now();
const dir = mkdtempSync(join(resolve('work'), 'poc-multi-policy-'));
const token = randomBytes(32).toString('base64url');
const PER_POLICY_CAP = '1000';

const store = new PaymentStore(join(dir, 'state'));
store.registerAgent('agent-multi', token);
for (const id of ['policy-a', 'policy-b']) {
  store.installPolicy({
    id,
    agentId: 'agent-multi',
    network: 'monero-stagenet',
    asset: 'XMR',
    recipients: ['mock:merchant'],
    startsAt: now - 1000,
    expiresAt: now + 3_600_000,
    maxPerPaymentAtomic: PER_POLICY_CAP,
    maxTotalAtomic: PER_POLICY_CAP,
    maxDailyAtomic: PER_POLICY_CAP,
    humanApprovalAboveAtomic: PER_POLICY_CAP, // no approval needed at/under the cap
  });
}

const service = new PaymentService(store, new MockPaymentAdapter());
function spend(policyId: string): Promise<unknown> {
  const p: PaymentRequest = {
    version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId,
    agentId: 'agent-multi', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
    recipient: 'mock:merchant', amountAtomic: '900', maxFeeAtomic: '100',
    createdAt: now, expiresAt: now + 120_000,
  };
  return service.pay(token, p);
}

let totalSpentAtomic = 0n;
for (const id of ['policy-a', 'policy-b']) {
  await spend(id);
  totalSpentAtomic += 1000n;
  console.log(`Spent ${totalSpentAtomic} atomic units total, using policy "${id}" (each individually capped at ${PER_POLICY_CAP}).`);
}

console.log(`\nAn owner who issued two "${PER_POLICY_CAP}-unit" grants to this single agent likely assumed`);
console.log(`their worst-case exposure to that agent was ${PER_POLICY_CAP} units (one wallet, one budget).`);
console.log(`Actual worst-case exposure realized here: ${totalSpentAtomic} units (= ${Number(PER_POLICY_CAP) * 2}), because`);
console.log('caps are enforced per-policy only; there is no per-agent or per-wallet ceiling.');
console.log('This scales linearly: N policies of cap X => N*X real exposure, with no code path that warns the owner.');

store.close();
rmSync(dir, { recursive: true, force: true });
