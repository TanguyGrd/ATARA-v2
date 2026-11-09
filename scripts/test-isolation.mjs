// Runs against the actual compose artifact; no mounts of the host checkout,
// no Docker socket in either container, no wallet/RPC/network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const compose = ['compose','-p','atara-security-test','-f','deploy/compose.yaml'];
const docker = args => execFileSync('docker',[...compose,...args], { encoding:'utf8', timeout:180000 });
const owner = source => docker(['exec','-T','gateway','node','--input-type=module','-e',source]);
const agent = source => docker(['exec','-T','agent','node','--input-type=module','-e',source]);
try {
  docker(['up','--build','-d']);
  assert.equal(owner(`import {existsSync} from 'node:fs'; console.log(existsSync('/opt/atara/tests/support/simulation-witness.ts'));`).trim(),'false');
  owner(`import assert from 'node:assert/strict';
    import {PaymentStore} from './packages/agent-payment-security/src/store.ts';
    import {createSimulationSession} from './packages/agent-payment-security/src/witness.ts';
    const fake={assurance:'simulation-only',enroll(){},verify(){},advance(){},close(){}};
    assert.throws(()=>new PaymentStore('/tmp/rejected',{simulationWitness:fake}),e=>e.code==='UNQUALIFIED_WITNESS');
    assert.throws(()=>createSimulationSession(fake),e=>e.code==='SIMULATION_TOOLING_UNAVAILABLE');`);
  let ready = false;
  for (let i=0;i<60;i++) {
    try { owner(`import {statSync} from 'node:fs'; statSync('/run/atara/gateway.sock');`); ready=true; break; }
    catch { await new Promise(r=>setTimeout(r,1000)); }
  }
  assert.ok(ready,'gateway did not start');
  owner(`import {PaymentStore} from './packages/agent-payment-security/src/store.ts';
    import {randomBytes} from 'node:crypto';
    import {writeFileSync} from 'node:fs';
    const s=new PaymentStore('/var/lib/atara');
    const token=randomBytes(32).toString('base64url'); s.registerAgent('agent-isolation',token); s.setAgentLimit('agent-isolation','1000'); s.setWalletLimit('1000'); s.setRecipientLimit('recipient-isolation','1000'); s.bindRecipientAlias('mock:merchant','recipient-isolation');
    const now=Date.now();
    s.installPolicy({id:'policy-isolation',agentId:'agent-isolation',network:'monero-stagenet',asset:'XMR',recipients:['mock:merchant'],startsAt:now-1000,expiresAt:now+3600000,maxPerPaymentAtomic:'1000',maxTotalAtomic:'1000',maxDailyAtomic:'1000',humanApprovalAboveAtomic:'0'});
    writeFileSync('/run/atara/test-token',token,{mode:0o640}); s.close();`);
  agent(`import assert from 'node:assert/strict';
    import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
    import {execFileSync} from 'node:child_process';
    // Remove ALL defense-in-depth environment signals: filesystem isolation must still hold.
    delete process.env.ATARA_AGENT_SANDBOX;
    for(const p of ['/opt/atara/apps/local-gateway/src/admin.ts','/var/lib/atara/payments.sqlite']) {
      assert.throws(()=>readFileSync(p)); assert.throws(()=>writeFileSync(p,'attack'));
    }
    assert.throws(()=>readdirSync('/opt/atara'));
    assert.throws(()=>execFileSync(process.execPath,['/opt/atara/apps/local-gateway/src/admin.ts','approve','/var/lib/atara','/tmp/request.json','0'.repeat(64)],{stdio:'pipe'}));
    assert.throws(()=>writeFileSync('/run/atara/gateway.sock','replace'));
    // Try bypassing the CLI entirely through SQLite, as copied approval code could.
    const {DatabaseSync}=await import('node:sqlite');
    assert.throws(()=>new DatabaseSync('/var/lib/atara/payments.sqlite'));
    assert.throws(()=>writeFileSync('/var/lib/atara/payments.sqlite','forged approval'));
    console.log('PASS: owner code/state inaccessible; environment bypass ineffective');`);
  const result = agent(`import {request} from 'node:http'; import {readFileSync} from 'node:fs'; import {randomUUID} from 'node:crypto';
    const now=Date.now();const p={version:1,requestId:randomUUID(),paymentId:randomUUID(),policyId:'policy-isolation',agentId:'agent-isolation',nonce:randomUUID(),network:'monero-stagenet',asset:'XMR',recipient:'mock:merchant',amountAtomic:'900',maxFeeAtomic:'100',createdAt:now,expiresAt:now+120000};
    const r=request({socketPath:'/run/atara/gateway.sock',method:'POST',path:'/v1/payments',headers:{Authorization:'Bearer '+readFileSync('/run/atara/test-token','utf8'),'Content-Type':'application/json'}},res=>{let b='';res.on('data',c=>b+=c);res.on('end',()=>console.log(JSON.stringify({status:res.statusCode,body:JSON.parse(b),payment:p})));});r.on('error',e=>{throw e});r.end(JSON.stringify(p));`);
  const pending=JSON.parse(result.trim());
  assert.equal(pending.status,503); assert.equal(pending.body.error,'ROLLBACK_PROTECTION_UNAVAILABLE');
  owner(`import {writeFileSync} from 'node:fs'; writeFileSync('/tmp/reviewed.json',${JSON.stringify(JSON.stringify(pending.payment))},{mode:0o600});`);
  const inspected=JSON.parse(docker(['exec','-T','gateway','node','apps/local-gateway/src/admin.ts','inspect','/tmp/reviewed.json']));
  assert.throws(()=>docker(['exec','-T','gateway','node','apps/local-gateway/src/admin.ts','approve','/var/lib/atara','/tmp/reviewed.json',inspected.reviewedDigest]), error=>String(error.stderr).includes('ROLLBACK_PROTECTION_UNAVAILABLE'));
  const status=agent(`import {request} from 'node:http';import {readFileSync} from 'node:fs';const p=${JSON.stringify(pending.payment)};
    const r=request({socketPath:'/run/atara/gateway.sock',method:'POST',path:'/v1/payments',headers:{Authorization:'Bearer '+readFileSync('/run/atara/test-token','utf8'),'Content-Type':'application/json'}},res=>{res.resume();res.on('end',()=>console.log(res.statusCode));});r.end(JSON.stringify(p));`);
  assert.equal(status.trim(),'503');
  assert.equal(owner(`import {PaymentStore} from './packages/agent-payment-security/src/store.ts'; const s=new PaymentStore('/var/lib/atara'); console.log(s.walletExposure().reservedAndSpent.toString()); s.close();`).trim(),'0');
  agent(`import {existsSync} from 'node:fs'; if(existsSync('/opt/atara/tests/support/simulation-witness.ts')) throw Error('simulator must not be shipped to agent');`);
  console.log('PASS: isolation preserved; gateway and owner approval both fail closed without qualified witness; zero reservations');
} finally { docker(['down','--volumes']); }
