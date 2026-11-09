// TEST MODEL ONLY. A sibling SQLite file is independent of a payment DB
// restore but is itself restorable. It is NOT a production anti-rollback root.
import { DatabaseSync } from 'node:sqlite';
import { join, dirname } from 'node:path';
import { createSimulationSession } from '../../packages/agent-payment-security/src/witness.ts';
import type { Checkpoint, SimulationWitness } from '../../packages/agent-payment-security/src/witness.ts';
import { LedgerEngine } from '../../packages/agent-payment-security/src/ledger-engine.ts';
import { parsePolicy } from '../../packages/protocol/src/index.ts';
import { hash } from '../../packages/privacy-infrastructure/src/index.ts';
import { fail } from '../../packages/protocol/src/index.ts';
import { privateDirectory, privateFile } from '../../packages/privacy-infrastructure/src/index.ts';

const knownTestWitnesses = new WeakSet<object>();
export class TestWitness implements SimulationWitness {
  readonly assurance = 'simulation-only' as const;
  #db: DatabaseSync;
  afterAdvance: (() => void) | undefined;
  beforeAdvance: (() => void) | undefined;
  constructor(path: string) {
    privateDirectory(dirname(path)); privateFile(path);
    this.#db = new DatabaseSync(path);
    this.#db.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS tip (singleton INTEGER PRIMARY KEY CHECK(singleton=1), wallet_id TEXT NOT NULL, sequence TEXT NOT NULL, digest TEXT NOT NULL) STRICT;`);
    knownTestWitnesses.add(this);
  }
  get enrolled(): boolean { return !!this.#db.prepare('SELECT 1 FROM tip').get(); }
  enroll(c: Checkpoint): void {
    const result = this.#db.prepare('INSERT INTO tip VALUES (1,?,?,?) ON CONFLICT(singleton) DO NOTHING').run(c.walletId,c.sequence,c.digest);
    if (result.changes !== 1) fail('WITNESS_ALREADY_ENROLLED',503);
  }
  verify(c: Checkpoint): void {
    const tip = this.#db.prepare('SELECT wallet_id,sequence,digest FROM tip WHERE singleton=1').get();
    if (!tip) fail('WITNESS_NOT_ENROLLED',503);
    if (tip.wallet_id !== c.walletId || tip.sequence !== c.sequence || tip.digest !== c.digest) fail('FINANCIAL_STATE_DIVERGENCE',503);
  }
  advance(previous: Checkpoint, next: Checkpoint): void {
    this.beforeAdvance?.();
    if (previous.walletId !== next.walletId || BigInt(next.sequence) !== BigInt(previous.sequence)+1n) fail('INVALID_WITNESS_ADVANCE',503);
    const result = this.#db.prepare('UPDATE tip SET sequence=?,digest=? WHERE singleton=1 AND wallet_id=? AND sequence=? AND digest=?')
      .run(next.sequence,next.digest,previous.walletId,previous.sequence,previous.digest);
    if (result.changes !== 1) fail('FINANCIAL_STATE_DIVERGENCE',503);
    this.afterAdvance?.();
  }
  close(): void { this.#db.close(); }
}
// Bind the exact concrete implementation; ignore instance/subclass overrides.
// This identity check prevents accidental fake test providers, not OS compromise.
Object.freeze(TestWitness.prototype);
export function bindKnownTestWitness(value: unknown): SimulationWitness {
  if(!value || typeof value!=='object' || !knownTestWitnesses.has(value))fail('UNREGISTERED_TEST_WITNESS',503);
  const w=value as TestWitness;
  return {assurance:'simulation-only',enroll:TestWitness.prototype.enroll.bind(w),verify:TestWitness.prototype.verify.bind(w),advance:TestWitness.prototype.advance.bind(w),close:TestWitness.prototype.close.bind(w)};
}
// Test-only constructor, not shipped. This software identity check rejects
// accidental/no-op impostors; it is explicitly NOT hardware attestation.
export class SimulationPaymentStore extends LedgerEngine {
  constructor(directory: string, witness: TestWitness) {
    if (!knownTestWitnesses.has(witness)) fail('UNREGISTERED_TEST_WITNESS',503);
    super(directory,createSimulationSession(witness));
  }
}
export function simulationStore(directory: string): SimulationPaymentStore {
  const witness = new TestWitness(join(dirname(directory),'independent-test-witness','tip.sqlite'));
  try {
    const store = new SimulationPaymentStore(directory,witness);
    if (!witness.enrolled) {
      try { store.enrollSimulationWitness(); } catch(error) { store.close(); throw error; }
    }
    return store;
  } catch(error) { try { witness.close(); } catch {} throw error; }
}
export function provisionSimulationLimits(store: SimulationPaymentStore, aliases: string[] = ['mock:merchant']): void {
  store.setWalletLimit('18446744073709551615');
  for (const [i,alias] of aliases.entries()) {
    store.setRecipientLimit('recipient-sim-'+i,'18446744073709551615');
    store.bindRecipientAlias(alias,'recipient-sim-'+i);
  }
}

// Owner-side fixture adaptation for the historical PoCs, never used by gateway.
export function auditSimulationStore(directory: string): SimulationPaymentStore {
  const store=simulationStore(directory);
  const install=store.installPolicy.bind(store);
  store.installPolicy=(value: unknown)=>{
    const p=parsePolicy(value);store.setWalletLimit('18446744073709551615');
    for(const alias of p.recipients) {
      const recipientId='recipient-audit-'+hash(alias).slice(0,16);
      if(!store.walletExposure().recipients.some(r=>r.recipientId===recipientId)) {
        store.setRecipientLimit(recipientId,'18446744073709551615');store.bindRecipientAlias(alias,recipientId);
      }
    }
    install(value);
  };
  return store;
}
