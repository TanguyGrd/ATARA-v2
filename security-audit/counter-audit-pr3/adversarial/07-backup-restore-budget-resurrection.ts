// ADVERSARIAL POC — NOT part of the official test suite.
//
// docs/THREAT_MODEL.md risk #4 and docs/LOCAL_API.md both explicitly warn:
// "ne pas revenir à une copie antérieure pour réactiver un budget" /
// "Les garanties anti-rejeu et plafonds ne traversent pas deux bases
// divergentes." This has never been demonstrated end to end against the
// NEW global per-agent cap specifically (SA-02's actual fix target) — only
// asserted as an open risk. This script demonstrates it concretely: spend
// an agent's entire global ceiling, snapshot-restore an OLDER copy of the
// SAME state directory (e.g. a naive filesystem backup taken before the
// spend, or a VM/container snapshot rollback), and show the "spent" budget
// comes back, fully resurrected, with zero code-level defense.
//
// This is not a new code defect — it is the expected, disclosed consequence
// of SQLite being the sole source of truth with no append-only ledger or
// external anti-rollback witness. The point of this PoC is to turn the
// disclosure into a measured demonstration, as the counter-audit mandate
// requires ("recherche de nouveaux risques... restauration d'anciennes
// bases de données... exécute réellement les tests possibles").
import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../../packages/private-wallet/src/adapter.ts';
import type { PaymentRequest } from '../../../packages/protocol/src/index.ts';
import { PaymentError } from '../../../packages/protocol/src/index.ts';

const now = Date.now();
mkdirSync(resolve('work'), { recursive: true });
const dir = mkdtempSync(join(resolve('work'), 'poc-backup-restore-'));
const stateDir = join(dir, 'state');
const backupDir = join(dir, 'backup-before-spend');

const CAP = '1000';
const store = new PaymentStore(stateDir);
const token = randomBytes(32).toString('base64url');
store.registerAgent('agent-restoretest', token);
store.setAgentLimit('agent-restoretest', CAP);
store.installPolicy({
  id: 'policy-restoretest', agentId: 'agent-restoretest', network: 'monero-stagenet', asset: 'XMR',
  recipients: ['mock:merchant'], startsAt: now - 1000, expiresAt: now + 3_600_000,
  maxPerPaymentAtomic: CAP, maxTotalAtomic: CAP, maxDailyAtomic: CAP, humanApprovalAboveAtomic: CAP,
});
store.close();

console.log(`Step 1: owner takes a routine filesystem backup BEFORE any spend (e.g. nightly snapshot).`);
cpSync(stateDir, backupDir, { recursive: true });

const store2 = new PaymentStore(stateDir);
const service = new PaymentService(store2, new MockPaymentAdapter());
function pay(amountAtomic: string): Promise<unknown> {
  const p: PaymentRequest = {
    version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: 'policy-restoretest',
    agentId: 'agent-restoretest', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
    recipient: 'mock:merchant', amountAtomic, maxFeeAtomic: '0', createdAt: now, expiresAt: now + 120_000,
  };
  return service.pay(token, p);
}

console.log('Step 2: agent legitimately spends the ENTIRE global cap (1000/1000).');
await pay('1000');
try {
  await pay('1');
  console.log('UNEXPECTED: a further payment succeeded while the cap should be exhausted.');
} catch (error) {
  console.log('Confirmed exhausted as designed:', error instanceof PaymentError ? error.code : error);
}
store2.close();

console.log('\nStep 3: owner (or malware, or a careless rollback, or a restored VM/container snapshot)');
console.log('restores the pre-spend backup over the live state directory.');
rmSync(stateDir, { recursive: true, force: true });
cpSync(backupDir, stateDir, { recursive: true });

const store3 = new PaymentStore(stateDir);
const service3 = new PaymentService(store3, new MockPaymentAdapter());
console.log('\nStep 4: same agent token, same policy, tries to spend the cap again on the restored copy.');
try {
  const receipt = await service3.pay(token, (() => {
    const p: PaymentRequest = {
      version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: 'policy-restoretest',
      agentId: 'agent-restoretest', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
      recipient: 'mock:merchant', amountAtomic: '1000', maxFeeAtomic: '0', createdAt: now, expiresAt: now + 120_000,
    };
    return p;
  })());
  console.log('*** BUDGET RESURRECTED *** the exhausted global cap paid out again after restoring an older copy:', receipt);
  console.log('Combined real spend across both "lives" of this state directory: 2000 atomic units against a cap of', CAP + '.');
} catch (error) {
  console.log('Still blocked (would be unexpected given no anti-rollback mechanism exists):', error instanceof PaymentError ? error.code : error);
}
store3.close();

rmSync(dir, { recursive: true, force: true });
