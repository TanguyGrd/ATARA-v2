import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { PaymentStore } from '../packages/agent-payment-security/src/store.ts';
import { simulationStore,provisionSimulationLimits } from './support/simulation-witness.ts';
import { PaymentService } from '../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../packages/private-wallet/src/adapter.ts';
import { randomBytes } from 'node:crypto';
import { temp } from './support/fixtures.ts';
import { fixture,payment,policy,NOW,code } from './support/fixtures.ts';

test('incremental totals match exact history through reservation, completion, uncertainty and UTC rollover',async t=>{
  const f=fixture({expiresAt:NOW+3*86400000,maxTotalAtomic:'100000',maxDailyAtomic:'100000'});t.after(()=>f.cleanup());
  for(let i=0;i<25;i++) {
    const p=payment({amountAtomic:String(i+1),maxFeeAtomic:'2'});
    f.store.reserve(f.token,p,NOW);
    if(i%3===0)f.store.complete(p.requestId,'mock:'+p.requestId);else if(i%3===1)f.store.markUnknown(p.requestId);
    assert.equal(f.store.verifyAccounting().consistent,true);
  }
  f.clock.now=NOW+86400000;await f.service.pay(f.token,payment({createdAt:f.clock.now,expiresAt:f.clock.now+120000}));
  f.store.revokePolicy('policy-test');f.store.installPolicy(policy({id:'policy-second',expiresAt:NOW+3*86400000}));
  assert.equal(f.store.verifyAccounting().consistent,true);assert.equal(f.store.walletExposure().reservedAndSpent,1075n);
});
test('reconciliation detects corrupt or missing current counters without rebuilding them',t=>{
  const f=fixture();f.store.reserve(f.token,payment(),NOW);f.store.close();
  t.after(()=>rmSync(f.dir,{recursive:true,force:true}));const file=join(f.dir,'state/payments.sqlite');
  const db=new DatabaseSync(file);db.exec("UPDATE usage_totals SET cost='0' WHERE scope='wallet'");db.close();
  const raw=new PaymentStore(join(f.dir,'state'));
  try {assert.throws(()=>raw.verifyAccounting(),code('ACCOUNTING_RECONCILIATION_REQUIRED'));assert.equal(raw.rollbackStatus().paymentsEnabled,false);} finally {raw.close();}
  const check=new DatabaseSync(file);assert.equal(check.prepare("SELECT cost FROM usage_totals WHERE scope='wallet'").get()!.cost,'0');check.close();
});
test('fault during incremental updates rolls back the reservation and all cumulative costs',async t=>{
  const dir=temp();const state=join(dir,'state');const raw=new PaymentStore(state);raw.close();
  const db=new DatabaseSync(join(state,'payments.sqlite'));
  // Enroll this known fault-injection schema BEFORE any witness binding.
  // The trigger remains unchanged: 700 fails after the wallet update, 701 succeeds.
  db.exec("CREATE TRIGGER reject_counter BEFORE INSERT ON usage_totals WHEN NEW.scope='agent' AND NEW.cost='700' BEGIN SELECT RAISE(ABORT,'injected counter failure'); END");db.close();
  const store=simulationStore(state);t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  provisionSimulationLimits(store);const token=randomBytes(32).toString('base64url');store.registerAgent('agent-test',token);store.setAgentLimit('agent-test','10000');store.installPolicy(policy());
  const adapter=new MockPaymentAdapter();const service=new PaymentService(store,adapter,()=>NOW);
  await assert.rejects(service.pay(token,payment()));assert.equal(adapter.calls,0);assert.equal(store.walletExposure().reservedAndSpent,0n);
  assert.equal(store.verifyAccounting().consistent,true);
  await service.pay(token,payment({amountAtomic:'601'}));assert.equal(store.walletExposure().reservedAndSpent,701n);
});
test('v3 migration computes cumulative amounts from existing rows without resetting usage',t=>{
  const f=fixture();f.store.reserve(f.token,payment(),NOW);f.store.close();t.after(()=>rmSync(f.dir,{recursive:true,force:true}));
  const db=new DatabaseSync(join(f.dir,'state/payments.sqlite'));db.exec("DROP TABLE usage_totals; UPDATE metadata SET value='3' WHERE key='schema_version'");db.close();
  const migrated=new PaymentStore(join(f.dir,'state'));
  try {assert.equal(migrated.walletExposure().reservedAndSpent,700n);assert.equal(migrated.verifyAccounting().consistent,true);assert.throws(()=>migrated.assertPaymentExecution(),code('ROLLBACK_PROTECTION_UNAVAILABLE'));} finally {migrated.close();}
});

test('schema tampering is covered by the full witness fingerprint',t=>{
  const f=fixture();t.after(()=>f.cleanup());const db=new DatabaseSync(join(f.dir,'state/payments.sqlite'));
  db.exec("CREATE TRIGGER altered_history AFTER INSERT ON payments BEGIN SELECT 1; END");db.close();
  assert.throws(()=>f.store.reserve(f.token,payment(),NOW),code('FINANCIAL_STATE_DIVERGENCE'));
});
