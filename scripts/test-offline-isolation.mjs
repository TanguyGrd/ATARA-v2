// Actual containers, independent UIDs, volumes and IPC groups; disposable data.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
const project='atara-offline-'+randomUUID().slice(0,8);
const args=['compose','-p',project,'-f','deploy/offline/compose.yaml'];
const docker=(a)=>execFileSync('docker',[...args,...a],{encoding:'utf8',timeout:180_000,stdio:['ignore','pipe','pipe']});
const agent=source=>docker(['exec','-T','agent','node','--input-type=module','-e',source]);
const owner=(...a)=>docker(['run','--rm','--no-deps','owner',...a]);
const agentCall=async(path,body)=>JSON.parse(agent(`import {request} from 'node:http';import {readFileSync} from 'node:fs';const payload=${JSON.stringify(body)};payload.token=readFileSync('/run/public/agent.token','utf8');const r=request({socketPath:'/run/public/gateway.sock',path:${JSON.stringify(path)},method:'POST',timeout:5000},res=>{let b='';res.on('data',c=>b+=c);res.on('end',()=>console.log(JSON.stringify({status:res.statusCode,body:JSON.parse(b)})));});r.on('timeout',()=>r.destroy(new Error('timeout')));r.on('error',e=>{throw e});r.end(JSON.stringify(payload));`).trim());
try {
  docker(['build']);docker(['run','--rm','--no-deps','init']);docker(['up','-d']);
  let ready=false;
  for(let i=0;i<40;i++) {try{agent(`import {statSync} from 'node:fs';statSync('/run/public/gateway.sock');`);ready=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}
  assert.ok(ready,'offline gateway not ready');
  for(const service of ['agent','gateway','signer','authority']) {
    const id=docker(['ps','-q',service]).trim();
    const info=JSON.parse(execFileSync('docker',['inspect',id],{encoding:'utf8'}))[0];
    assert.equal(info.HostConfig.NetworkMode,'none');assert.equal(info.HostConfig.ReadonlyRootfs,true);assert.deepEqual(info.HostConfig.CapDrop,['ALL']);
    assert.equal(info.Mounts.some(m=>m.Source.includes('docker.sock')),false);
  }
  agent(`import assert from 'node:assert/strict';import {existsSync,readFileSync,writeFileSync} from 'node:fs';
    delete process.env.ATARA_AGENT_SANDBOX;
    for(const path of ['/lab/gateway/state.sqlite','/lab/signer/proof.pem','/lab/owner/approval.pem','/lab/authority/gateway.sqlite','/run/sign/signer.sock','/run/fresh/gateway.sock','/opt/atara/experiments'])assert.equal(existsSync(path),false);
    assert.throws(()=>writeFileSync('/run/public/gateway.sock','replace'));
    assert.throws(()=>writeFileSync('/run/public/agent.token','forge'));`);
  docker(['exec','-T','gateway','node','--input-type=module','-e',`import assert from 'node:assert/strict';import {existsSync} from 'node:fs';for(const p of ['/lab/signer/proof.pem','/lab/owner/approval.pem','/lab/authority/gateway.sqlite'])assert.equal(existsSync(p),false);`]);
  docker(['exec','-T','signer','node','--input-type=module','-e',`import assert from 'node:assert/strict';import {existsSync} from 'node:fs';for(const p of ['/lab/gateway/ledger/payments.sqlite','/lab/owner/approval.pem','/lab/authority/gateway.sqlite'])assert.equal(existsSync(p),false);`]);
  const now=Date.now(),p={version:1,requestId:randomUUID(),paymentId:randomUUID(),policyId:'policy-offline',agentId:'agent-offline',nonce:randomUUID(),network:'monero-stagenet',asset:'XMR',recipient:'mock:merchant',amountAtomic:'600',maxFeeAtomic:'100',createdAt:now,expiresAt:now+120000};
  const prepared=await agentCall('/prepare',{payment:p});assert.equal(prepared.status,200);assert.equal(prepared.body.feeAtomic,'10');
  const denied=await agentCall('/execute',{requestId:p.requestId});assert.equal(denied.body.error,'HUMAN_APPROVAL_REQUIRED');
  assert.equal((await agentCall('/approve',{requestId:p.requestId})).status,404);
  owner('review','/lab',p.requestId,prepared.body.intentDigest,'accept');
  const pending=await agentCall('/execute',{requestId:p.requestId});assert.equal(pending.body.status,'pending');
  const completed=JSON.parse(owner('confirm','/lab',p.requestId));assert.equal(completed.status,'completed');
  const replay=await agentCall('/execute',{requestId:p.requestId});assert.equal(replay.body.error,'EXECUTION_ALREADY_ATTEMPTED');
  assert.equal(JSON.parse(owner('exposure','/lab')).reservedAndSpent,'700');
  // Even calling the signer directly from the trusted gateway without a grant
  // cannot forge owner approval or make a proof; agent has no signer mount.
  docker(['exec','-T','gateway','node','--input-type=module','-e',`import assert from 'node:assert/strict';import {callLocal} from './experiments/offline-monero/ipc.ts';await assert.rejects(()=>callLocal('/run/sign/signer.sock','/sign',{}));await assert.rejects(()=>callLocal('/run/sign/signer.sock','/admin',{}),e=>e.code==='NO_ADMIN_INTERFACE');`]);
  // Break authority connectivity: there is no cached-checkpoint fallback.
  docker(['stop','authority']);
  assert.equal((await agentCall('/status',{requestId:p.requestId})).status,503);
  console.log('PASS: real offline agent/gateway/signer/authority isolation; exact owner approval; pending/completed; replay; authority loss fail-closed');
} catch(error) {
  try{process.stderr.write(docker(['logs','--no-color']));}catch{}
  if(error.stderr)process.stderr.write(error.stderr.toString());throw error;
} finally {docker(['down','--volumes','--remove-orphans']);}
