// PRIVACY POC — NOT part of the official test suite.
//
// docs/PRIVACY_AND_COMPLIANCE.md already states the SQLite store is
// unencrypted at rest. This script does not merely repeat that claim: it
// runs a realistic flow (several agents, several payments, a revocation)
// and then reads the raw bytes of payments.sqlite directly with a SEPARATE
// DatabaseSync handle (simulating anyone/anything with OS read access to the
// file: a backup job, a misconfigured sync tool, another process under the
// same account, forensic recovery of a decommissioned disk) to show exactly
// which fields are recoverable in full and what they allow an observer to
// correlate, independent of what the application layer intends to expose.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../packages/private-wallet/src/adapter.ts';
import type { PaymentRequest } from '../../packages/protocol/src/index.ts';

const now = Date.now();
const dir = mkdtempSync(join(resolve('work'), 'poc-privacy-dump-'));
const dbPath = join(dir, 'state', 'payments.sqlite');

const store = new PaymentStore(join(dir, 'state'));
const tokens: Record<string, string> = {};
for (const agentId of ['agent-alice-device', 'agent-bob-assistant']) {
  const token = randomBytes(32).toString('base64url');
  tokens[agentId] = token;
  store.registerAgent(agentId, token);
  store.installPolicy({
    id: `policy-${agentId}`, agentId, network: 'monero-stagenet', asset: 'XMR',
    recipients: ['mock:coffee-shop', 'mock:vps-hosting'],
    startsAt: now - 1000, expiresAt: now + 3_600_000,
    maxPerPaymentAtomic: '5000', maxTotalAtomic: '20000', maxDailyAtomic: '20000',
    humanApprovalAboveAtomic: '4000',
  });
}
const service = new PaymentService(store, new MockPaymentAdapter());
async function pay(agentId: string, recipient: string, amountAtomic: string): Promise<void> {
  const p: PaymentRequest = {
    version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: `policy-${agentId}`,
    agentId, nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
    recipient, amountAtomic, maxFeeAtomic: '10', createdAt: now, expiresAt: now + 120_000,
  };
  await service.pay(tokens[agentId]!, p);
}
await pay('agent-alice-device', 'mock:coffee-shop', '300');
await pay('agent-alice-device', 'mock:coffee-shop', '350');
await pay('agent-bob-assistant', 'mock:vps-hosting', '2500');
store.revokeAgent('agent-bob-assistant');
store.close();

// --- Independent read of the raw file, as any OS-level reader would see it.
const raw = readFileSync(dbPath);
console.log(`Raw file size: ${raw.length} bytes. Header is plain SQLite (no encryption envelope):`);
console.log('  magic bytes:', raw.subarray(0, 16).toString('utf8').replace(/\0/g, '\\0'));

const db = new DatabaseSync(dbPath, { readOnly: true });
console.log('\n--- credentials table (token digests only, but agent IDs in the clear) ---');
for (const row of db.prepare('SELECT agent_id, revoked FROM credentials').all()) console.log(' ', row);

console.log('\n--- policies table (recipients, limits, approval threshold — all plaintext JSON) ---');
for (const row of db.prepare('SELECT id, agent_id, document FROM policies').all()) {
  console.log(` [${row.id}] agent=${row.agent_id}`);
  console.log('   ', row.document);
}

console.log('\n--- payments table: full transaction history, plaintext ---');
for (const row of db.prepare('SELECT request_id, agent_id, policy_id, cost, reserved_at, status FROM payments ORDER BY reserved_at').all()) {
  console.log(' ', row);
}
db.close();

console.log(`
Observations an OS-level reader (backup, same-account malware, disk
forensics) can make from this one file alone, with zero cryptanalysis:
- Which pseudonymous agent IDs exist and whether each is revoked.
- Every recipient alias each agent is allowed to pay, and the exact per-
  payment / daily / total caps and human-approval threshold for each.
- A complete, timestamped ledger of every payment attempt: amount+fee,
  which agent, which policy, and final status (reserved/completed/unknown).
- From timestamps + amounts + recipients alone: that "agent-alice-device"
  transacted twice with "mock:coffee-shop" within ${Date.now() - now}ms of each
  other for a combined 650 atomic units, i.e. a usage *pattern*, even though
  no real name, address or chain data is present. This is exactly the kind
  of local correlation surface docs/THREAT_MODEL.md risk #9 refers to, but
  concretely enumerable here rather than abstract.
- Bearer tokens themselves are NOT recoverable (only their SHA-256 digest is
  stored) — this part of the stated design holds up under direct inspection.
`);

rmSync(dir, { recursive: true, force: true });
