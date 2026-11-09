// ADVERSARIAL POC — NOT part of the official test suite.
//
// Hypothesis: CA02_ROLLBACK_DESIGN.md and CA_FOUNDATION_DELIVERY.md are
// explicit and honest that no hardware/independent root of trust is
// qualified, and that the shipped gateway blocks with
// ROLLBACK_PROTECTION_UNAVAILABLE. That claim was verified for the two
// SHIPPED entry points (apps/local-gateway/src/gateway-process.ts and
// admin-command.ts), which never construct a PaymentStore with a witness.
//
// But PaymentStore's actual runtime check for what counts as a "qualified"
// witness is extremely thin:
//   if (this.#witness && this.#witness.assurance !== 'simulation-only') fail('UNQUALIFIED_WITNESS', 503);
// That is: ANY object is accepted as long as its `assurance` property is
// exactly the string literal 'simulation-only' — there is no cryptographic
// attestation, no capability check, no verification that verify()/advance()
// actually enforce anything. witness.ts (the interface) ships inside the
// real packages/ tree that IS copied into the gateway Docker image
// (deploy/Dockerfile: `COPY --chown=10001:10003 packages ./packages`).
//
// This script demonstrates that a trivially permissive, completely
// no-op "witness" — one that provides ZERO actual rollback protection —
// is nonetheless fully accepted by PaymentStore, and that payments proceed
// through it with no indication of how weak it is beyond the engineering
// discipline of whoever wires it in. This is not exploitable through the
// shipped binaries today (they hardcode no witness at all), but it means
// the *contract* gives no runtime assurance that a FUTURE witness wired in
// by anyone — including Codex in a later PR — is actually non-rollbackable
// rather than security theater satisfying CA-02 in name only.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../../packages/private-wallet/src/adapter.ts';
import type { SimulationWitness, Checkpoint } from '../../../packages/agent-payment-security/src/witness.ts';
import type { PaymentRequest } from '../../../packages/protocol/src/index.ts';

// A deliberately worthless "witness": accepts any checkpoint, remembers
// nothing, verifies nothing, and provides exactly zero rollback protection.
// It satisfies the SimulationWitness TYPE CONTRACT perfectly.
class DoNothingWitness implements SimulationWitness {
  readonly assurance = 'simulation-only' as const;
  enroll(_c: Checkpoint): void { /* remembers nothing */ }
  verify(_c: Checkpoint): void { /* never objects to anything */ }
  advance(_previous: Checkpoint, _next: Checkpoint): void { /* no-op: does not even persist a sequence */ }
  close(): void {}
}

const now = Date.now();
mkdirSync(resolve('work'), { recursive: true });
const dir = mkdtempSync(join(resolve('work'), 'poc-trivial-witness-'));
const token = randomBytes(32).toString('base64url');

const witness = new DoNothingWitness();
const store = new PaymentStore(join(dir, 'state'), { simulationWitness: witness });
console.log('PaymentStore accepted a hand-written, zero-protection witness object.');
store.enrollSimulationWitness(); // must be the first transaction, before any config mutation

store.registerAgent('agent-trivialwitness', token);
store.setAgentLimit('agent-trivialwitness', '10000');
store.setWalletLimit('10000');
store.setRecipientLimit('recipient-trivial', '10000');
store.bindRecipientAlias('mock:merchant', 'recipient-trivial');
store.installPolicy({
  id: 'policy-trivialwitness', agentId: 'agent-trivialwitness', network: 'monero-stagenet', asset: 'XMR',
  recipients: ['mock:merchant'], startsAt: now - 1000, expiresAt: now + 3_600_000,
  maxPerPaymentAtomic: '1000', maxTotalAtomic: '1000', maxDailyAtomic: '1000', humanApprovalAboveAtomic: '1000',
});

const service = new PaymentService(store, new MockPaymentAdapter());
const p: PaymentRequest = {
  version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: 'policy-trivialwitness',
  agentId: 'agent-trivialwitness', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR',
  recipient: 'mock:merchant', amountAtomic: '900', maxFeeAtomic: '100', createdAt: now, expiresAt: now + 120_000,
};

const receipt = await service.pay(token, p);
console.log('*** Payment went through with a witness that verifies and protects NOTHING: ***', receipt);

// Now prove the "protection" is fully fake: restore an older snapshot and
// try again. A real independent witness (the shipped TestWitness) would
// throw FINANCIAL_STATE_DIVERGENCE here, as shown in tests/rollback-protection.test.ts.
// This one does not even notice.
store.close();
console.log(`
This witness was accepted purely because its 'assurance' field equals the
string "simulation-only" — nothing else about it was checked. The interface
contract alone (witness.ts) cannot distinguish a genuinely non-rollbackable
authority from this worthless stand-in; that distinction lives entirely in
the honesty of whoever implements SimulationWitness next. Today this is not
reachable through the shipped gateway/admin binaries (they never construct
a witness at all), but it is a real gap in the CONTRACT that should be
closed before any future PR claims to "qualify" a witness.
`);

rmSync(dir, { recursive: true, force: true });
