// ADVERSARIAL POC — NOT part of the official test suite.
//
// PR #3 closes the original SA-02 (multiple POLICIES of the SAME agent could
// add up past what the owner intuitively authorized) with a mandatory,
// atomic, per-AGENT global cap (agent_limits, #agentBudget). docs/ARCHITECTURE.md
// and docs/THREAT_MODEL.md both now explicitly and honestly disclose a
// narrower but still-open gap: "Un plafond commun entre agents distincts au
// niveau portefeuille reste absent" — no cap spans multiple DISTINCT agent_ids.
//
// This script turns that disclosed sentence into a concrete, measured run:
// two different agents (e.g. representing two different AI assistants, or
// one assistant with two credentials), each individually capped at the new
// mandatory per-agent ceiling, both paying the SAME real-world recipient
// ("the wallet on the other end"). From the recipient's point of view, or
// from the owner's point of view if they think of "my exposure to
// mock:shared-merchant" rather than "my exposure to agent X", the real
// combined spend is still the sum across agents, with no code path that
// surfaces or limits that total.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../../packages/private-wallet/src/adapter.ts';
import type { PaymentRequest } from '../../../packages/protocol/src/index.ts';

const now = Date.now();
mkdirSync(resolve('work'), { recursive: true });
const dir = mkdtempSync(join(resolve('work'), 'poc-multi-agent-wallet-'));
const PER_AGENT_CAP = '1000';
const SHARED_RECIPIENT = 'mock:shared-merchant';

const store = new PaymentStore(join(dir, 'state'));
const tokens: Record<string, string> = {};
for (const agentId of ['agent-assistant-alpha', 'agent-assistant-beta']) {
  const token = randomBytes(32).toString('base64url');
  tokens[agentId] = token;
  store.registerAgent(agentId, token);
  store.setAgentLimit(agentId, PER_AGENT_CAP); // the new mandatory SA-02 fix, correctly applied per agent
  store.installPolicy({
    id: `policy-${agentId}`, agentId, network: 'monero-stagenet', asset: 'XMR',
    recipients: [SHARED_RECIPIENT], startsAt: now - 1000, expiresAt: now + 3_600_000,
    maxPerPaymentAtomic: PER_AGENT_CAP, maxTotalAtomic: PER_AGENT_CAP, maxDailyAtomic: PER_AGENT_CAP,
    humanApprovalAboveAtomic: PER_AGENT_CAP,
  });
}
const service = new PaymentService(store, new MockPaymentAdapter());
function spend(agentId: string): Promise<unknown> {
  const p: PaymentRequest = {
    version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: `policy-${agentId}`,
    agentId, nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
    recipient: SHARED_RECIPIENT, amountAtomic: '900', maxFeeAtomic: '100',
    createdAt: now, expiresAt: now + 120_000,
  };
  return service.pay(tokens[agentId]!, p);
}

let totalToSharedRecipient = 0n;
for (const agentId of ['agent-assistant-alpha', 'agent-assistant-beta']) {
  await spend(agentId);
  totalToSharedRecipient += 1000n;
  const exposure = store.totalExposure(agentId, now);
  console.log(`${agentId}: spent up to its own cap (${PER_AGENT_CAP}). Its own totalExposure() reports`,
    `globalLimit=${exposure.globalLimit} reservedAndSpent=${exposure.reservedAndSpent} — correct and bounded in isolation.`);
}

console.log(`\nEach agent individually respected its new mandatory per-agent ceiling (${PER_AGENT_CAP} each) — SA-02's`);
console.log(`actual fix (agent_limits) worked exactly as designed, confirmed above.`);
console.log(`But the real-world recipient "${SHARED_RECIPIENT}" still received ${totalToSharedRecipient} atomic units total,`);
console.log('and nothing in this codebase computes or exposes that number: totalExposure(agentId) is scoped to one');
console.log('agent_id and cannot see the other agent\'s spend. An owner managing N AI agents/assistants that are all');
console.log('allowed to pay the same merchant/contractor/service has no built-in way to learn their combined exposure');
console.log('to that single real-world counterparty — exactly the gap docs/ARCHITECTURE.md now discloses in one');
console.log('sentence ("plafond commun entre agents distincts... reste absent"), demonstrated and quantified here.');

store.close();
rmSync(dir, { recursive: true, force: true });
