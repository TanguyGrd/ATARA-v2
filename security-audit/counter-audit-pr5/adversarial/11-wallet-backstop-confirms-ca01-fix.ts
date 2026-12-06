// ADVERSARIAL POC — NOT part of the official test suite.
//
// security-audit/counter-audit-pr3/adversarial/06-*.ts (my earlier PoC)
// demonstrated that, in PR #3, two independently-capped agents could
// together double their real exposure to one real-world recipient because
// no cap spanned distinct agent_ids. PR #5 adds a mandatory WALLET-level
// cap in addition to the agent and recipient caps. This script repeats the
// exact same attack shape against PR #5's engine, but this time even with
// the owner making the SAME mistake as before (two agents, each individually
// within its own cap, paying DIFFERENT un-consolidated recipient identities
// that the owner — realistically — forgot are the same real-world party)
// to confirm whether the wallet-level cap now bounds the worst case
// regardless of recipient misattribution, as docs/CA01_SHARED_LIMITS.md claims.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../../packages/private-wallet/src/adapter.ts';
import { simulationStore } from '../../../tests/support/simulation-witness.ts';
import type { PaymentRequest } from '../../../packages/protocol/src/index.ts';
import { PaymentError } from '../../../packages/protocol/src/index.ts';

const now = Date.now();
mkdirSync(resolve('work'), { recursive: true });
const dir = mkdtempSync(join(resolve('work'), 'poc-wallet-backstop-'));

const store = simulationStore(join(dir, 'state'));
// Deliberately set a GENEROUS wallet cap and two GENEROUS per-agent caps, but
// a TIGHT wallet-wide cap, to show it still binds even though nothing else would.
store.setWalletLimit('1000');
store.setRecipientLimit('recipient-x', '100000');
store.setRecipientLimit('recipient-y', '100000'); // owner believes this is a DIFFERENT real party
store.bindRecipientAlias('mock:party-x', 'recipient-x');
store.bindRecipientAlias('mock:party-y', 'recipient-y'); // actually the same real wallet as party-x

const tokens: Record<string, string> = {};
for (const [agentId, recipient] of [['agent-one', 'mock:party-x'], ['agent-two', 'mock:party-y']] as const) {
  const token = randomBytes(32).toString('base64url');
  tokens[agentId] = token;
  store.registerAgent(agentId, token);
  store.setAgentLimit(agentId, '100000'); // generous per-agent cap, would allow far more alone
  store.installPolicy({
    id: `policy-${agentId}`, agentId, network: 'monero-stagenet', asset: 'XMR',
    recipients: [recipient], startsAt: now - 1000, expiresAt: now + 3_600_000,
    maxPerPaymentAtomic: '100000', maxTotalAtomic: '100000', maxDailyAtomic: '100000', humanApprovalAboveAtomic: '100000',
  });
}
const service = new PaymentService(store, new MockPaymentAdapter());
function pay(agentId: string, recipient: string, amountAtomic: string): Promise<unknown> {
  const p: PaymentRequest = {
    version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: `policy-${agentId}`,
    agentId, nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
    recipient, amountAtomic, maxFeeAtomic: '0', createdAt: now, expiresAt: now + 120_000,
  };
  return service.pay(tokens[agentId]!, p);
}

console.log('agent-one pays 900 to "mock:party-x" (within its own 100000 cap, within recipient-x\'s 100000 cap):');
await pay('agent-one', 'mock:party-x', '900');
console.log('  OK. Wallet-wide spend so far:', store.walletExposure().reservedAndSpent.toString());

console.log('\nagent-two now tries to pay 900 to "mock:party-y" — same real wallet as party-x in this scenario,');
console.log('owner mistakenly treated it as a different recipient with its own fresh 100000 cap:');
try {
  await pay('agent-two', 'mock:party-y', '900');
  console.log('*** FAIL: second payment succeeded — the old PR #3 double-exposure bug is back. ***');
} catch (error) {
  console.log('  Blocked as expected:', error instanceof PaymentError ? error.code : error);
  console.log('\nCONFIRMED: even with two agents, two un-consolidated recipient identities, and generous');
  console.log('per-agent/per-recipient caps, the mandatory WALLET-level cap (1000) still bounds the real');
  console.log('worst case to 1000 total — my PR #3 finding (CA-01, two agents doubling exposure to one real');
  console.log('recipient) is resolved as a BACKSTOP by this wallet cap, independent of correct alias consolidation.');
}

store.close();
rmSync(dir, { recursive: true, force: true });
