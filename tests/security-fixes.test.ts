import { simulationStore } from './support/simulation-witness.ts';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, rmSync } from 'node:fs';
import { PaymentStore } from '../packages/agent-payment-security/src/store.ts';
import { paymentDigest } from '../packages/privacy-infrastructure/src/index.ts';
import { fixture, payment, policy, NOW, code, temp } from './support/fixtures.ts';

test('global cap counts fees across policies and survives revocation, expiry and restart', async t => {
  const f=fixture(); t.after(()=>f.cleanup());
  f.store.setAgentLimit('agent-test','1000');
  f.store.installPolicy(policy({id:'policy-second'}));
  await f.service.pay(f.token,payment()); // 700, including fee
  f.store.revokePolicy('policy-test');
  const other=simulationStore(join(f.dir,'state'));
  try {
    assert.throws(()=>other.reserve(f.token,payment({policyId:'policy-second',amountAtomic:'201',maxFeeAtomic:'100'}),NOW),code('AGENT_TOTAL_LIMIT'));
    other.reserve(f.token,payment({policyId:'policy-second',amountAtomic:'200',maxFeeAtomic:'100'}),NOW);
  } finally {other.close();}
  assert.equal(f.store.totalExposure('agent-test',NOW).reservedAndSpent,1000n);
  assert.equal(f.adapter.calls,1);
});
test('unknown and reserved payments count; lowering/raising cap never resets usage', async t => {
  const f=fixture();t.after(()=>f.cleanup()); f.store.setAgentLimit('agent-test','1000');
  const p=payment();f.store.reserve(f.token,p,NOW);f.store.markUnknown(p.requestId);
  f.store.setAgentLimit('agent-test','0');
  await assert.rejects(f.service.pay(f.token,payment()),code('AGENT_TOTAL_LIMIT'));
  f.store.setAgentLimit('agent-test','1000');
  await assert.rejects(f.service.pay(f.token,payment({amountAtomic:'301',maxFeeAtomic:'0'})),code('AGENT_TOTAL_LIMIT'));
  assert.equal(f.adapter.calls,0);
});
test('global lifetime cap does not reset on UTC day or policy expiry', async t=>{
  const f=fixture({expiresAt:NOW+1000});t.after(()=>f.cleanup());f.store.setAgentLimit('agent-test','700');
  await f.service.pay(f.token,payment());
  f.store.installPolicy(policy({id:'policy-tomorrow',startsAt:NOW+86400000,expiresAt:NOW+172800000}));
  f.clock.now=NOW+86400000;
  await assert.rejects(f.service.pay(f.token,payment({policyId:'policy-tomorrow',createdAt:f.clock.now,expiresAt:f.clock.now+120000})),code('AGENT_TOTAL_LIMIT'));
});
test('missing cap is fail-closed, including old credentials after reopening', t=>{
  const dir=temp();t.after(()=>rmSync(dir,{recursive:true,force:true}));const token=randomBytes(32).toString('base64url');
  let s=new PaymentStore(join(dir,'state'));s.registerAgent('agent-test',token);s.installPolicy(policy());s.close();
  // Reproduce a real schema-1 ledger without any agent limit table.
  const legacy=new DatabaseSync(join(dir,'state/payments.sqlite'));
  legacy.exec("DROP TABLE agent_limits; UPDATE metadata SET value='1' WHERE key='schema_version'");legacy.close();
  s=new PaymentStore(join(dir,'state'));
  try {assert.throws(()=>s.reserve(token,payment(),NOW),code('AGENT_LIMIT_REQUIRED'));s.setAgentLimit('agent-test','0');assert.throws(()=>s.reserve(token,payment(),NOW),code('AGENT_TOTAL_LIMIT'));}
  finally {s.close();}
});
test('invalid global limits are refused and exact uint64 arithmetic is retained', t=>{
  const f=fixture({maxPerPaymentAtomic:'18446744073709551615',maxTotalAtomic:'18446744073709551615',maxDailyAtomic:'18446744073709551615',humanApprovalAboveAtomic:'18446744073709551615'});t.after(()=>f.cleanup());
  for(const v of ['-1','1.0','18446744073709551616','01']) assert.throws(()=>f.store.setAgentLimit('agent-test',v),code('INVALID_AMOUNT'));
  assert.throws(()=>f.store.setAgentLimit('agent-missing','1'),code('AGENT_NOT_FOUND'));
  f.store.setAgentLimit('agent-test','18446744073709551615');
  f.store.reserve(f.token,payment({amountAtomic:'18446744073709551614',maxFeeAtomic:'1'}),NOW);
  f.store.installPolicy(policy({id:'policy-second'}));
  assert.throws(()=>f.store.reserve(f.token,payment({policyId:'policy-second',amountAtomic:'1',maxFeeAtomic:'0'}),NOW),code('AGENT_TOTAL_LIMIT'));
});
test('owner approval cannot bypass a global ceiling reduced after approval', async t=>{
  const f=fixture({humanApprovalAboveAtomic:'0'});t.after(()=>f.cleanup());f.store.setAgentLimit('agent-test','1000');
  const p=payment();f.store.approve(p,paymentDigest(p),NOW);f.store.setAgentLimit('agent-test','699');
  await assert.rejects(f.service.pay(f.token,p),code('AGENT_TOTAL_LIMIT'));assert.equal(f.adapter.calls,0);
  const q=payment();assert.throws(()=>f.store.approve(q,paymentDigest(q),NOW),code('AGENT_TOTAL_LIMIT'));
});
test('double approval gives an explicit 409 and original approval stays single-use', async t=>{
  const f=fixture({humanApprovalAboveAtomic:'0'});t.after(()=>f.cleanup());const p=payment();f.store.approve(p,paymentDigest(p),NOW);
  assert.throws(()=>f.store.approve(p,paymentDigest(p),NOW),e=>code('APPROVAL_ALREADY_PENDING')(e) && (e as {status:number}).status===409);
  await f.service.pay(f.token,p);assert.throws(()=>f.store.approve(p,paymentDigest(p),NOW),code('DUPLICATE_PAYMENT'));assert.equal(f.adapter.calls,1);
});
test('exposure excludes inactive/revoked policies but lifetime use stays visible', t=>{
  const f=fixture();t.after(()=>f.cleanup());f.store.setAgentLimit('agent-test','1000');
  f.store.installPolicy(policy({id:'policy-second'}));f.store.installPolicy(policy({id:'policy-future',startsAt:NOW+1}));
  f.store.reserve(f.token,payment(),NOW);
  assert.deepEqual(f.store.totalExposure('agent-test',NOW),{maxPossible:6000n,spentTotal:700n,globalLimit:1000n,reservedAndSpent:700n});
  f.store.revokePolicy('policy-test');assert.equal(f.store.totalExposure('agent-test',NOW).spentTotal,0n);
  f.store.revokeAgent('agent-test');assert.equal(f.store.totalExposure('agent-test',NOW).maxPossible,0n);assert.equal(f.store.totalExposure('agent-test',NOW).reservedAndSpent,700n);
});
test('independent processes racing different permissions cannot exceed global cap', {timeout:20000}, async t=>{
  const f=fixture();t.after(()=>f.cleanup());f.store.setAgentLimit('agent-test','1000');f.store.installPolicy(policy({id:'policy-second'}));
  const children=Array.from({length:12},()=>fork(fileURLToPath(new URL('./support/reserve-child.ts',import.meta.url)),[],{stdio:['ignore','ignore','pipe','ipc']}));
  t.after(()=>children.forEach(c=>{if(c.exitCode===null)c.kill();}));
  await Promise.all(children.map(c=>new Promise<void>((resolve,reject)=>{c.once('message',()=>resolve());c.once('error',reject);c.once('exit',()=>reject(Error('child exited before ready')));} )));
  const results=await Promise.all(children.map((c,i)=>new Promise<string>((resolve,reject)=>{let result='';c.once('message',(m:{result:string})=>result=m.result);c.once('error',reject);c.once('exit',n=>n===0?resolve(result):reject(Error('child failed')));c.send({dir:join(f.dir,'state'),token:f.token,payment:payment({policyId:i%2?'policy-second':'policy-test'}),now:NOW});})));
  assert.equal(results.filter(r=>r==='reserved').length,1);assert.equal(results.filter(r=>r==='AGENT_TOTAL_LIMIT').length,11);
  assert.equal(f.store.totalExposure('agent-test',NOW).reservedAndSpent,700n);
});
test('runtime range and owner sandbox signal reject before loading storage', ()=>{
  for(const version of ['v22.23.4','v24.22.0','v25.0.0','v24.22.1-rc.1']) {
    const r=spawnSync(process.execPath,['--input-type=module','-e',`Object.defineProperty(process,'version',{value:${JSON.stringify(version)}}); await import('./scripts/runtime-guard.mjs')`],{encoding:'utf8'});
    assert.equal(r.status,1);assert.match(r.stderr,/UNSUPPORTED_NODE_VERSION/);
  }
  for(const version of ['v24.22.1','v24.22.2','v24.23.0']) {
    const r=spawnSync(process.execPath,['--input-type=module','-e',`Object.defineProperty(process,'version',{value:${JSON.stringify(version)}}); await import('./scripts/runtime-guard.mjs')`],{encoding:'utf8'});assert.equal(r.status,0);
  }
  for(const entry of ['admin','main','admin-command','gateway-process']) {
    const r=spawnSync(process.execPath,[`apps/local-gateway/src/${entry}.ts`],{env:{...process.env,ATARA_AGENT_SANDBOX:'0'},encoding:'utf8'});
    assert.equal(r.status,1);assert.match(r.stderr,/OWNER_CONTEXT_REQUIRED/);
  }
});

test('shared transport group never weakens private state directory permissions', async t=>{
  const { startGateway }=await import('../apps/local-gateway/src/server.ts');
  const { statSync }=await import('node:fs');
  const f=fixture();t.after(()=>f.cleanup());
  const group=process.getgid!();
  const {server,socketPath}=await startGateway(f.service,join(f.dir,'transport'),group);
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  assert.equal(statSync(join(f.dir,'transport')).mode & 0o777,0o750);
  assert.equal(statSync(socketPath).mode & 0o777,0o660);
  assert.throws(()=>new PaymentStore(join(f.dir,'transport')),code('UNSAFE_STATE_DIRECTORY'));
  await assert.rejects(startGateway(f.service,join(f.dir,'wrong-group'),group+1),code('UNSAFE_SOCKET_GROUP'));
});
