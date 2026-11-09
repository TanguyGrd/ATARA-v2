import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { simulationStore } from './support/simulation-witness.ts';
import { rmSync } from 'node:fs';
import { temp } from './support/fixtures.ts';
import { fixture, policy, payment, NOW, code } from './support/fixtures.ts';

function addSecond(f: ReturnType<typeof fixture>, recipient='mock:merchant'): string {
  const token=randomBytes(32).toString('base64url');
  f.store.registerAgent('agent-second',token);f.store.setAgentLimit('agent-second','10000');
  f.store.installPolicy(policy({id:'policy-second',agentId:'agent-second',recipients:[recipient]}));
  return token;
}
test('CA-01 recipient ceiling is shared across distinct agents, including fees', async t=>{
  const f=fixture();t.after(()=>f.cleanup());const other=addSecond(f);
  f.store.setRecipientLimit('recipient-sim-0','1000');
  await f.service.pay(f.token,payment());
  await assert.rejects(f.service.pay(other,payment({agentId:'agent-second',policyId:'policy-second'})),code('RECIPIENT_TOTAL_LIMIT'));
  const e=f.store.walletExposure();assert.equal(e.reservedAndSpent,700n);assert.equal(e.recipients[0]!.reservedAndSpent,700n);assert.equal(f.adapter.calls,1);
});
test('CA-01 wallet ceiling spans all agents and all recipient identities', async t=>{
  const f=fixture();t.after(()=>f.cleanup());const other=addSecond(f,'mock:other');
  f.store.setRecipientLimit('recipient-other','10000');f.store.bindRecipientAlias('mock:other','recipient-other');f.store.setWalletLimit('1000');
  await f.service.pay(f.token,payment());
  await assert.rejects(f.service.pay(other,payment({agentId:'agent-second',policyId:'policy-second',recipient:'mock:other'})),code('WALLET_TOTAL_LIMIT'));
  assert.equal(f.store.walletExposure().reservedAndSpent,700n);assert.equal(f.adapter.calls,1);
});
test('changing an alias or permission cannot reset the recipient ceiling', async t=>{
  const f=fixture({recipients:['mock:merchant','mock:alternate']});t.after(()=>f.cleanup());
  f.store.bindRecipientAlias('mock:alternate','recipient-sim-0');f.store.setRecipientLimit('recipient-sim-0','1000');
  await f.service.pay(f.token,payment());f.store.installPolicy(policy({id:'policy-new',recipients:['mock:alternate']}));
  f.store.revokePolicy('policy-test');
  await assert.rejects(f.service.pay(f.token,payment({policyId:'policy-new',recipient:'mock:alternate',amountAtomic:'301',maxFeeAtomic:'0'})),code('RECIPIENT_TOTAL_LIMIT'));
  assert.throws(()=>f.store.bindRecipientAlias('mock:alternate','recipient-sim-0'),code('RECIPIENT_ALIAS_IMMUTABLE'));
});
test('request cannot select a different wallet, recipient identity or agent identity', async t=>{
  const f=fixture();t.after(()=>f.cleanup());
  for(const field of ['walletId','wallet_id','recipientId','recipient_id']) await assert.rejects(f.service.pay(f.token,{...payment(),[field]:'attacker-id'}),code('INVALID_SCHEMA'));
  await assert.rejects(f.service.pay(f.token,payment({agentId:'agent-second'})),code('AGENT_BINDING_MISMATCH'));
  assert.equal(f.adapter.calls,0);
});
test('wallet and recipient configuration are mandatory, never inferred from policy', async t=>{
  const f=fixture({recipients:['mock:unmapped']});t.after(()=>f.cleanup());
  await assert.rejects(f.service.pay(f.token,payment({recipient:'mock:unmapped'})),code('RECIPIENT_LIMIT_REQUIRED'));
  assert.equal(f.adapter.calls,0);
});
test('reductions and revocations retain completed, reserved and unknown consumption', async t=>{
  const f=fixture();t.after(()=>f.cleanup());const p=payment();f.store.reserve(f.token,p,NOW);f.store.markUnknown(p.requestId);
  f.store.setWalletLimit('699');await assert.rejects(f.service.pay(f.token,payment()),code('WALLET_TOTAL_LIMIT'));
  f.store.setWalletLimit('2000');f.store.setRecipientLimit('recipient-sim-0','699');await assert.rejects(f.service.pay(f.token,payment()),code('RECIPIENT_TOTAL_LIMIT'));
  f.store.setRecipientLimit('recipient-sim-0','2000');f.store.revokeRecipient('recipient-sim-0');
  f.store.setRecipientLimit('recipient-sim-0','9999');await assert.rejects(f.service.pay(f.token,payment()),code('RECIPIENT_REVOKED'));
  f.store.revokeAgent('agent-test');const e=f.store.walletExposure();assert.equal(e.reservedAndSpent,700n);assert.equal(e.agents[0]!.reservedAndSpent,700n);assert.equal(e.recipients[0]!.reservedAndSpent,700n);
});
test('wallet revocation is not undone by raising its ceiling', async t=>{
  const f=fixture();t.after(()=>f.cleanup());f.store.revokeWallet();f.store.setWalletLimit('999999');
  await assert.rejects(f.service.pay(f.token,payment()),code('WALLET_REVOKED'));assert.equal(f.adapter.calls,0);
});
test('concurrent agents atomically share recipient or wallet ceilings', {timeout:60000}, async t=>{
  for(const scope of ['recipient','wallet']) {
    const f=fixture();const other=addSecond(f);
    try {
      if(scope==='recipient') f.store.setRecipientLimit('recipient-sim-0','1000'); else f.store.setWalletLimit('1000');
      const children=Array.from({length:12},()=>fork(fileURLToPath(new URL('./support/reserve-child.ts',import.meta.url)),[],{stdio:['ignore','ignore','pipe','ipc']}));
      try {
        await Promise.all(children.map(c=>new Promise<void>((resolve,reject)=>{c.once('message',()=>resolve());c.once('error',reject);c.once('exit',()=>reject(Error('child exited before ready')));} )));
        const results=await Promise.all(children.map((c,i)=>new Promise<string>((resolve,reject)=>{
          let result='';c.once('message',(m:{result:string})=>result=m.result);c.once('error',reject);c.once('exit',n=>n===0?resolve(result):reject(Error('child failed')));
          c.send({dir:join(f.dir,'state'),token:i%2?other:f.token,payment:payment(i%2?{agentId:'agent-second',policyId:'policy-second'}:{}),now:NOW});
        })));
        assert.equal(results.filter(r=>r==='reserved').length,1,JSON.stringify(results));
        assert.equal(results.filter(r=>r===(scope==='wallet'?'WALLET_TOTAL_LIMIT':'RECIPIENT_TOTAL_LIMIT')).length,11,JSON.stringify(results));
        assert.equal(f.store.walletExposure().reservedAndSpent,700n);
      } finally {children.forEach(c=>{if(c.exitCode===null)c.kill();});}
    } finally {f.cleanup();}
  }
});

test('fresh wallet cannot spend with only agent and permission limits installed', t=>{
  const dir=temp();const store=simulationStore(join(dir,'state'));const token=randomBytes(32).toString('base64url');
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  store.registerAgent('agent-test',token);store.setAgentLimit('agent-test','1000');store.installPolicy(policy());
  assert.throws(()=>store.reserve(token,payment(),NOW),code('WALLET_LIMIT_REQUIRED'));
  store.setWalletLimit('1000');assert.throws(()=>store.reserve(token,payment(),NOW),code('RECIPIENT_LIMIT_REQUIRED'));
});
