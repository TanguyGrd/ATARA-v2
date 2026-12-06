import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PaymentStore } from '../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../packages/private-wallet/src/adapter.ts';
import { hash, tokenHash } from '../packages/privacy-infrastructure/src/index.ts';
import { paymentDigest } from '../packages/privacy-infrastructure/src/index.ts';
import { simulationStore, provisionSimulationLimits, TestWitness } from './support/simulation-witness.ts';
import { temp, payment, policy, NOW, code } from './support/fixtures.ts';

function ledger(t: TestContext) {
  const dir=temp();const state=join(dir,'state');const token=randomBytes(32).toString('base64url');
  let store: PaymentStore | undefined=simulationStore(state);
  provisionSimulationLimits(store);store.registerAgent('agent-test',token);store.setAgentLimit('agent-test','10000');store.installPolicy(policy());
  t.after(()=>{store?.close();rmSync(dir,{recursive:true,force:true});});
  return {dir,state,token,get store(){return store!;},close(){store!.close();store=undefined;},open(){store=simulationStore(state);return store;}};
}
test('CA-02 shipped store blocks an otherwise authorized payment without qualified witness', async t=>{
  const l=ledger(t);l.close();const raw=new PaymentStore(l.state);const adapter=new MockPaymentAdapter();
  try {
    await assert.rejects(new PaymentService(raw,adapter,()=>NOW).pay(l.token,payment()),code('ROLLBACK_PROTECTION_UNAVAILABLE'));
    const p=payment();assert.throws(()=>raw.approve(p,paymentDigest(p),NOW),code('ROLLBACK_PROTECTION_UNAVAILABLE'));
    assert.equal(raw.rollbackStatus().paymentsEnabled,false);assert.equal(adapter.calls,0);assert.equal(raw.walletExposure().reservedAndSpent,0n);
  } finally {raw.close();}
});
test('independent witness model detects an older whole state-directory backup', t=>{
  const l=ledger(t);l.close();const backup=join(l.dir,'old-backup');cpSync(l.state,backup,{recursive:true});
  l.open().reserve(l.token,payment(),NOW);l.close();rmSync(l.state,{recursive:true,force:true});cpSync(backup,l.state,{recursive:true});
  const restored=l.open();assert.throws(()=>restored.reserve(l.token,payment(),NOW),code('FINANCIAL_STATE_DIVERGENCE'));
});
test('model detects replacing only payments.sqlite while keeping other local state', t=>{
  const l=ledger(t);l.close();const backup=join(l.dir,'old.sqlite');cpSync(join(l.state,'payments.sqlite'),backup);
  l.open().reserve(l.token,payment(),NOW);l.close();cpSync(backup,join(l.state,'payments.sqlite'));
  assert.throws(()=>l.open().reserve(l.token,payment(),NOW),code('FINANCIAL_STATE_DIVERGENCE'));
});
test('partial table restore cannot preserve a valid financial checkpoint', t=>{
  const l=ledger(t);l.store.reserve(l.token,payment(),NOW);l.close();
  const db=new DatabaseSync(join(l.state,'payments.sqlite'));db.exec('DELETE FROM payments');db.close();
  assert.throws(()=>l.open().reserve(l.token,payment(),NOW),code('FINANCIAL_STATE_DIVERGENCE'));
});
test('restoring old authorization limits or revocations is detected independently', t=>{
  const l=ledger(t);l.store.setWalletLimit('1000');l.store.revokeRecipient('recipient-sim-0');l.close();
  const db=new DatabaseSync(join(l.state,'payments.sqlite'));db.exec("UPDATE wallet_limits SET max_total='100000'; UPDATE recipients SET revoked=0");db.close();
  assert.throws(()=>l.open().reserve(l.token,payment(),NOW),code('FINANCIAL_STATE_DIVERGENCE'));
});
test('missing witness cannot be silently recreated for a used financial ledger', t=>{
  const l=ledger(t);l.store.reserve(l.token,payment(),NOW);l.close();
  rmSync(join(l.dir,'independent-test-witness'),{recursive:true,force:true});
  assert.throws(()=>l.open(),code('WITNESS_ENROLLMENT_FORBIDDEN'));
});
test('copies of one ledger cannot fork spending against one independent witness', t=>{
  const l=ledger(t);l.close();const copy=join(l.dir,'copy');cpSync(l.state,copy,{recursive:true});
  l.open().reserve(l.token,payment(),NOW);
  const branch=simulationStore(copy);
  try {assert.throws(()=>branch.reserve(l.token,payment(),NOW),code('FINANCIAL_STATE_DIVERGENCE'));} finally {branch.close();}
});
test('independent witness commit followed by a crash before DB commit fails closed', {timeout:30000}, async t=>{
  const l=ledger(t);l.close();
  const c=fork(fileURLToPath(new URL('./support/witness-crash-child.ts',import.meta.url)),[],{stdio:['ignore','ignore','pipe','ipc']});
  t.after(()=>{if(c.exitCode===null)c.kill();});
  const exit=new Promise<number|null>((resolve,reject)=>{c.once('exit',resolve);c.once('error',reject);});
  c.send({state:l.state,token:l.token,payment:payment(),now:NOW});assert.equal(await exit,0);
  assert.throws(()=>l.open().reserve(l.token,payment(),NOW),code('FINANCIAL_STATE_DIVERGENCE'));
});
test('failure before independent witness advance rolls back and permits a safe retry', t=>{
  const l=ledger(t);l.close();
  const witness=new TestWitness(join(l.dir,'independent-test-witness/tip.sqlite'));
  const advance=witness.advance.bind(witness);witness.advance=()=>{throw Error('injected unavailable witness');};
  const s=new PaymentStore(l.state,{simulationWitness:witness});
  try {assert.throws(()=>s.reserve(l.token,payment(),NOW),/injected unavailable/);} finally{s.close();}
  const fresh=l.open();fresh.reserve(l.token,payment(),NOW);assert.equal(fresh.walletExposure().reservedAndSpent,700n);
});
test('restoring both simulation witness and DB demonstrates the missing trust root', t=>{
  const l=ledger(t);l.close();const dbBackup=join(l.dir,'db-backup');const witnessBackup=join(l.dir,'witness-backup');
  cpSync(l.state,dbBackup,{recursive:true});cpSync(join(l.dir,'independent-test-witness'),witnessBackup,{recursive:true});
  l.open().reserve(l.token,payment(),NOW);l.close();
  rmSync(l.state,{recursive:true,force:true});rmSync(join(l.dir,'independent-test-witness'),{recursive:true,force:true});
  cpSync(dbBackup,l.state,{recursive:true});cpSync(witnessBackup,join(l.dir,'independent-test-witness'),{recursive:true});
  // Intentional negative control: a snapshot-able test witness cannot detect
  // joint rollback. This provider is excluded from the shipped gateway image.
  l.open().reserve(l.token,payment(),NOW);l.close();
  const shipped=new PaymentStore(l.state);
  try {assert.throws(()=>shipped.reserve(l.token,payment(),NOW),code('ROLLBACK_PROTECTION_UNAVAILABLE'));} finally {shipped.close();}
});
test('v2 migration retains usage/replay records and freezes unattributed recipients', t=>{
  const l=ledger(t);const old=payment();l.store.reserve(l.token,old,NOW);l.close();
  const db=new DatabaseSync(join(l.state,'payments.sqlite'));
  db.exec(`PRAGMA foreign_keys=OFF;
    DROP INDEX payments_recipient;
    ALTER TABLE payments DROP COLUMN recipient_id;
    DROP TABLE recipient_aliases; DROP TABLE recipients; DROP TABLE wallet_limits;
    DELETE FROM metadata WHERE key IN ('wallet_id','witness_sequence');
    UPDATE metadata SET value='2' WHERE key='schema_version';`);db.close();
  const migrated=new PaymentStore(l.state);
  try {
    migrated.setWalletLimit('10000');assert.equal(migrated.walletExposure().reservedAndSpent,700n);assert.equal(migrated.walletExposure().unattributed,700n);
    assert.throws(()=>migrated.reserve(l.token,old,NOW),code('DUPLICATE_PAYMENT'));
    assert.throws(()=>migrated.reserve(l.token,payment(),NOW),code('LEGACY_ACCOUNTING_RECONCILIATION_REQUIRED'));
    assert.throws(()=>migrated.approve(payment(), '0'.repeat(64),NOW),code('APPROVAL_DIGEST_MISMATCH'));
  } finally {migrated.close();}
});

test('genuine schema-1 ledger upgrades without resurrecting spent amounts', async t=>{
  const dir=temp();const state=join(dir,'state');mkdirSync(state,{mode:0o700});
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const { chmodSync }=await import('node:fs');
  const file=join(state,'payments.sqlite');const db=new DatabaseSync(file);const token=randomBytes(32).toString('base64url');const old=payment();
  db.exec(`CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;
    INSERT INTO metadata VALUES ('schema_version','1'),('last_clock','${NOW}');
    CREATE TABLE credentials(agent_id TEXT PRIMARY KEY,digest TEXT UNIQUE NOT NULL,revoked INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE TABLE policies(id TEXT PRIMARY KEY,agent_id TEXT NOT NULL REFERENCES credentials(agent_id),document TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE TABLE approvals(digest TEXT PRIMARY KEY,expires_at INTEGER NOT NULL) STRICT;
    CREATE TABLE payments(request_id TEXT PRIMARY KEY,payment_id TEXT UNIQUE NOT NULL,nonce_hash TEXT UNIQUE NOT NULL,agent_id TEXT NOT NULL REFERENCES credentials(agent_id),policy_id TEXT NOT NULL REFERENCES policies(id),digest TEXT NOT NULL,cost TEXT NOT NULL,reserved_at INTEGER NOT NULL,status TEXT NOT NULL,reference TEXT) STRICT;`);
  db.prepare('INSERT INTO credentials VALUES (?,?,0)').run('agent-test',tokenHash(token));
  db.prepare('INSERT INTO policies VALUES (?,?,?,0)').run('policy-test','agent-test',JSON.stringify(policy()));
  db.prepare("INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,'completed',?)").run(old.requestId,old.paymentId,hash(old.nonce),old.agentId,old.policyId,paymentDigest(old),'700',NOW,'mock:'+old.requestId);db.close();chmodSync(file,0o600);
  const store=new PaymentStore(state);
  try {
    assert.equal(store.walletExposure().unattributed,700n);store.setAgentLimit('agent-test','10000');store.setWalletLimit('10000');
    assert.throws(()=>store.reserve(token,payment(),NOW),code('LEGACY_ACCOUNTING_RECONCILIATION_REQUIRED'));
    assert.throws(()=>store.reserve(token,old,NOW),code('DUPLICATE_PAYMENT'));
    assert.equal(store.totalExposure('agent-test',NOW).reservedAndSpent,700n);
  } finally {store.close();}
});

test('concurrent copied databases share one compare-and-advance authority in the model', {timeout:30000}, async t=>{
  const l=ledger(t);l.store.setWalletLimit('1000');l.close();const copy=join(l.dir,'fork-copy');cpSync(l.state,copy,{recursive:true});
  const children=[l.state,copy].map(()=>fork(fileURLToPath(new URL('./support/reserve-child.ts',import.meta.url)),[],{stdio:['ignore','ignore','pipe','ipc']}));
  t.after(()=>children.forEach(c=>{if(c.exitCode===null)c.kill();}));
  await Promise.all(children.map(c=>new Promise<void>((resolve,reject)=>{c.once('message',()=>resolve());c.once('error',reject);c.once('exit',()=>reject(Error('child not ready')));} )));
  const results=await Promise.all(children.map((c,i)=>new Promise<string>((resolve,reject)=>{
    let result='';c.once('message',(m:{result:string})=>result=m.result);c.once('error',reject);c.once('exit',n=>n===0?resolve(result):reject(Error('child failed')));
    c.send({dir:i?copy:l.state,token:l.token,payment:payment(),now:NOW});
  })));
  assert.deepEqual([...results].sort(),['FINANCIAL_STATE_DIVERGENCE','reserved'].sort());
});
