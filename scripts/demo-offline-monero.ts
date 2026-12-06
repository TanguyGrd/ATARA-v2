import './runtime-guard.mjs';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setupLab,labConfig } from '../experiments/offline-monero/lab.ts';
import { callLocal } from '../experiments/offline-monero/ipc.ts';
import type { PreparedTransfer } from '../experiments/offline-monero/adapter/index.ts';
import type { PaymentRequest } from '../packages/protocol/src/index.ts';
import type { ChildProcess } from 'node:child_process';
mkdirSync('work',{recursive:true});const root=mkdtempSync(resolve('work/offline-demo-'));
const cli=resolve('experiments/offline-monero/cli.ts'),children:ChildProcess[]=[];
const out=(step:string,result:unknown)=>console.log(JSON.stringify({step,mode:'offline-fake',result}));
async function start(role:string):Promise<void> {
  const child=spawn(process.execPath,[cli,role,root],{stdio:['ignore','pipe','pipe']});children.push(child);
  await new Promise<void>((res,rej)=>{
    const timer=setTimeout(()=>rej(Error(role+' startup timeout')),10_000);let errors='';
    child.stderr!.on('data',(c:Buffer)=>{errors+=c.toString();});
    child.stdout!.on('data',(c:Buffer)=>{if(c.toString().includes('offline_service_ready')){clearTimeout(timer);res();}});
    child.once('exit',code=>{clearTimeout(timer);rej(Error(role+' exited '+code+': '+errors));});
  });
}
const payment=():PaymentRequest=>{const now=Date.now();return {version:1,requestId:randomUUID(),paymentId:randomUUID(),policyId:'policy-offline',agentId:'agent-offline',nonce:randomUUID(),network:'monero-stagenet',asset:'XMR',recipient:'mock:merchant',amountAtomic:'600',maxFeeAtomic:'100',createdAt:now,expiresAt:now+120_000};};
try {
  setupLab(root);await start('authority');await start('signer');await start('gateway');
  const c=labConfig(root),token=readFileSync(join(root,'public','agent.token'),'utf8'),p=payment();
  const prepared=await callLocal(c.gatewaySocket,'/prepare',{token,payment:p}) as PreparedTransfer;
  out('1_agent_prepare',{recipient:p.recipient,amountAtomic:p.amountAtomic,feeAtomic:prepared.feeAtomic,requiredConfirmations:prepared.requiredConfirmations,intentDigest:prepared.intentDigest});
  await assert.rejects(()=>callLocal(c.gatewaySocket,'/execute',{token,requestId:p.requestId}),e=>e instanceof Error&&e.message==='HUMAN_APPROVAL_REQUIRED');
  out('2_financial_authorization','HUMAN_APPROVAL_REQUIRED');
  execFileSync(process.execPath,[cli,'review',root,p.requestId,prepared.intentDigest,'accept'],{stdio:'pipe'});
  out('3_owner_review','exact digest approved outside agent process');
  const receipt=await callLocal(c.gatewaySocket,'/execute',{token,requestId:p.requestId}) as {status:string};
  assert.equal(receipt.status,'pending');out('4_5_6_freshness_signer_submission',receipt);
  const completion=JSON.parse(execFileSync(process.execPath,[cli,'confirm',root,p.requestId],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
  assert.equal(completion.status,'completed');out('7_fake_confirmations',completion);
  await assert.rejects(()=>callLocal(c.gatewaySocket,'/execute',{token,requestId:p.requestId}),e=>e instanceof Error&&e.message==='EXECUTION_ALREADY_ATTEMPTED');
  out('replay','EXECUTION_ALREADY_ATTEMPTED');
  await assert.rejects(()=>callLocal(c.gatewaySocket,'/prepare',{token,payment:{...payment(),maxFeeAtomic:'1'}}),e=>e instanceof Error&&e.message==='FEE_LIMIT_EXCEEDED');
  out('fee_exceeded','FEE_LIMIT_EXCEEDED');
  await assert.rejects(()=>callLocal(c.gatewaySocket,'/approve',{token,requestId:p.requestId}));out('agent_admin_bypass','NO_ADMIN_INTERFACE');
  const denied=payment(),deniedPrepared=await callLocal(c.gatewaySocket,'/prepare',{token,payment:denied}) as PreparedTransfer;
  execFileSync(process.execPath,[cli,'review',root,denied.requestId,deniedPrepared.intentDigest,'deny'],{stdio:'pipe'});
  await assert.rejects(()=>callLocal(c.gatewaySocket,'/execute',{token,requestId:denied.requestId}));out('owner_refusal','failed, no reservation or signature');
  const exposure=JSON.parse(execFileSync(process.execPath,[cli,'exposure',root],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
  assert.equal(exposure.reservedAndSpent,'700');out('conservative_exposure',{reservedAndSpentAtomic:exposure.reservedAndSpent,productionEnabled:false});
} finally {
  for(const child of children.reverse()){
    if(child.exitCode===null){child.kill('SIGTERM');await new Promise<void>(res=>{const timer=setTimeout(()=>{child.kill('SIGKILL');res();},5_000);child.once('exit',()=>{clearTimeout(timer);res();});});}
  }
  rmSync(root,{recursive:true,force:true});
}
