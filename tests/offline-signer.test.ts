import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GuardedDomain } from '../experiments/offline-monero/domain.ts';
import { FakeMoneroWalletRpcAdapter } from '../experiments/offline-monero/adapter/index.ts';
import { FreshnessClient, enrollFreshness, startFreshnessService } from '../experiments/offline-monero/freshness/index.ts';
import { OfflineSigner, SIGNER_SCHEMA, makeGrant, makeOwnerApproval, verifyProof } from '../experiments/offline-monero/signer.ts';
import type { OfflineGrant } from '../experiments/offline-monero/signer.ts';
import { installSignerLimits } from '../experiments/offline-monero/signer-limits.ts';
import { policy, payment, NOW } from './support/fixtures.ts';

const code=(expected:string)=>(error:unknown)=>error instanceof Error && error.message===expected;
function pair() {const p=generateKeyPairSync('ed25519');return {privateKey:p.privateKey.export({type:'pkcs8',format:'pem'}).toString(),publicKey:p.publicKey.export({type:'spki',format:'pem'}).toString()};}
const socket=(dir:string,label:string)=>process.platform==='win32'?`\\\\.\\pipe\\atara-signer-${label}-${randomUUID()}`:join(dir,`${label}.sock`);

async function fixture(options:{human?:boolean;total?:string;wallet?:string}={}) {
  const dir=mkdtempSync(join(tmpdir(),'atara-signer-'));
  const owner=pair(),proof=pair(),gatewayKey=randomBytes(32),freshnessKey=randomBytes(32),signerKey=randomBytes(32);
  const gatewayCheckpoint={walletId:'gateway-wallet-test-0001',sequence:'0',digest:'0'.repeat(64)};
  const gatewayPath=socket(dir,'g'),signerPath=socket(dir,'s');
  const gatewayDb=join(dir,'gateway-authority.sqlite'),signerDb=join(dir,'signer-authority.sqlite');
  enrollFreshness({databasePath:gatewayDb,key:freshnessKey,initial:gatewayCheckpoint});
  const gatewayService=await startFreshnessService({databasePath:gatewayDb,socketPath:gatewayPath,key:freshnessKey});
  const gatewayFreshness=new FreshnessClient({socketPath:gatewayPath,walletId:gatewayCheckpoint.walletId,key:freshnessKey});
  const signerDirectory=join(dir,'signer-state'),signerWallet='signer-wallet-test-0001';
  GuardedDomain.initialize(signerDirectory,signerWallet,SIGNER_SCHEMA);
  const signerClient=new FreshnessClient({socketPath:signerPath,walletId:signerWallet,key:signerKey});
  const domain=new GuardedDomain(signerDirectory,[],signerClient);
  const configuredPolicy=policy({humanApprovalAboveAtomic:options.human?'0':'1000',...(options.total?{maxTotalAtomic:options.total,maxDailyAtomic:options.total}:{})});
  domain.db.prepare('INSERT INTO ownerpolicies(id,document,revoked) VALUES(?,?,0)').run(configuredPolicy.id,JSON.stringify(configuredPolicy));
  installSignerLimits(domain.db, {
    wallet: options.wallet ?? '10000',
    agents: [{ id: configuredPolicy.agentId, limit: '10000' }],
    recipients: [{ id: 'recipient-test', limit: '10000', aliases: configuredPolicy.recipients }],
  });
  enrollFreshness({databasePath:signerDb,key:signerKey,initial:domain.snapshot()});
  const signerService=await startFreshnessService({databasePath:signerDb,socketPath:signerPath,key:signerKey});
  const clock={now:NOW};
  const signer=new OfflineSigner(domain,{gatewayKey,ownerPublicKey:owner.publicKey,proofPrivateKey:proof.privateKey,gatewayFreshness,now:()=>clock.now});
  const adapter=new FakeMoneroWalletRpcAdapter({feeAtomic:'5'});
  function prepare() {return adapter.prepare(payment());}
  function grant(human=!!options.human) {const p=prepare();return makeGrant(p,gatewayCheckpoint,human?makeOwnerApproval(p,owner.privateKey):null,gatewayKey,clock.now);}
  return {dir,owner,proof,gatewayKey,gatewayCheckpoint,gatewayFreshness,gatewayService,signerClient,domain,signer,adapter,clock,grant,prepare,async close(){signer.close();adapter.close();domain.close();gatewayFreshness.close();signerClient.close();await gatewayService.close();await signerService.close();rmSync(dir,{recursive:true,force:true});}};
}

test('isolated fake signer consumes an authorized intent durably and returns only authenticated fake proof',async()=>{
  const f=await fixture({human:true});
  try {
    const grant=f.grant(),signed=await f.signer.sign(grant);
    assert.deepEqual(verifyProof(signed,grant.prepared,f.proof.publicKey),signed);
    assert.equal(signed.signed_txset,`fake-signed:${grant.prepared.intentDigest}`);
    assert.equal(f.domain.db.prepare('SELECT cost FROM used').get()?.cost,'700');
    await assert.rejects(f.signer.sign(grant),code('SIGNER_INTENT_ALREADY_USED'));
    assert.equal(f.domain.db.prepare('SELECT COUNT(*) AS n FROM used').get()?.n,1);
    await f.domain.verify();
  }finally{await f.close();}
});

test('signer rejects altered amount, destination, fee, grant MAC and extra fields before consumption',async()=>{
  const f=await fixture({human:true});
  try {
    const g=f.grant();
    const amount=structuredClone(g);(amount.prepared.request as {amountAtomic:string}).amountAtomic='601';
    const destination=structuredClone(g);(destination.prepared.request as {recipient:string}).recipient='mock:other';
    const fee=structuredClone(g);(fee.prepared as {feeAtomic:string}).feeAtomic='6';
    for(const altered of [amount,destination,fee,{...g,mac:'0'.repeat(64)},{...g,admin:true}]) await assert.rejects(f.signer.sign(altered));
    assert.equal(f.domain.db.prepare('SELECT COUNT(*) AS n FROM used').get()?.n,0);
    assert.throws(()=>verifyProof({intentDigest:g.prepared.intentDigest,signed_txset:`fake-signed:${g.prepared.intentDigest}`,signature:'A'.repeat(86)},g.prepared,f.proof.publicKey),code('INVALID_FAKE_PROOF'));
  }finally{await f.close();}
});

test('signer independently enforces human approval and refuses genuine approval for a different quote',async()=>{
  const f=await fixture({human:true});
  try {
    const missing=f.grant(false);await assert.rejects(f.signer.sign(missing),code('HUMAN_APPROVAL_REQUIRED'));
    const other=f.prepare(),approval=makeOwnerApproval(other,f.owner.privateKey),target=f.prepare();
    const swapped=makeGrant(target,f.gatewayCheckpoint,approval,f.gatewayKey,f.clock.now);
    await assert.rejects(f.signer.sign(swapped),code('INVALID_OWNER_APPROVAL'));
    const forged=makeGrant(target,f.gatewayCheckpoint,{...makeOwnerApproval(target,f.owner.privateKey),signature:'A'.repeat(86)},f.gatewayKey,f.clock.now);
    await assert.rejects(f.signer.sign(forged),code('INVALID_OWNER_APPROVAL'));
    assert.equal(f.domain.db.prepare('SELECT COUNT(*) AS n FROM used').get()?.n,0);
  }finally{await f.close();}
});

test('signer denies expired, revoked and stale-checkpoint grants without consuming an intent',async()=>{
  const f=await fixture();
  try {
    const expired=f.grant();f.clock.now=NOW+30_000;
    await assert.rejects(f.signer.sign(expired),code('SIGNER_GRANT_EXPIRED'));
    f.clock.now=NOW+30_001;
    await f.domain.run(()=>{f.domain.db.prepare('UPDATE ownerpolicies SET revoked=1').run();});
    await assert.rejects(f.signer.sign(f.grant()),code('POLICY_REVOKED'));
    const stale=f.grant();
    await f.gatewayFreshness.advance(f.gatewayCheckpoint,{...f.gatewayCheckpoint,sequence:'1',digest:'a'.repeat(64)});
    await assert.rejects(f.signer.sign(stale),code('FRESHNESS_DIVERGENCE'));
    assert.equal(f.domain.db.prepare('SELECT COUNT(*) AS n FROM used').get()?.n,0);
  }finally{await f.close();}
});

test('concurrent signing serializes one-shot usage and enforces independent cumulative limits',async()=>{
  const f=await fixture({total:'1000'});
  try {
    const g=f.grant();
    const outcomes=await Promise.allSettled(Array.from({length:8},()=>f.signer.sign(g)));
    assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1);
    assert(outcomes.filter(o=>o.status==='rejected').every(o=>o.reason.message==='SIGNER_INTENT_ALREADY_USED'));
    await assert.rejects(f.signer.sign(f.grant()),code('TOTAL_LIMIT'));
    assert.equal(f.domain.db.prepare('SELECT COUNT(*) AS n FROM used').get()?.n,1);
  }finally{await f.close();}
});

test('independent authorities enforce a shared signer wallet even with two valid owner approvals',async()=>{
  const f=await fixture({human:true,wallet:'1399'});
  try {
    const other=policy({id:'policy-other',humanApprovalAboveAtomic:'0'});
    await f.domain.run(()=>f.domain.db.prepare('INSERT INTO ownerpolicies(id,document) VALUES(?,?)').run(other.id,JSON.stringify(other)));
    const prepared=f.adapter.prepare(payment({policyId:other.id}));
    const approved=makeGrant(prepared,f.gatewayCheckpoint,makeOwnerApproval(prepared,f.owner.privateKey),f.gatewayKey,NOW);
    await f.signer.sign(f.grant());
    await assert.rejects(f.signer.sign(approved),code('WALLET_TOTAL_LIMIT'));
    assert.equal(f.domain.db.prepare('SELECT COUNT(*) AS n FROM used').get()?.n,1);
    await f.domain.verify();
  }finally{await f.close();}
});

test('fake signer refuses clock rollback and disconnected freshness without fallback',async()=>{
  const f=await fixture();
  try {
    const g=f.grant();await f.signer.sign(g);
    f.clock.now=NOW-1;
    // makeGrant deliberately cannot authorize a future-dated request; preserve
    // an already valid gateway grant to exercise the signer's independent clock.
    const another=f.prepare(),next:OfflineGrant=makeGrant(another,f.gatewayCheckpoint,null,f.gatewayKey,NOW);
    await assert.rejects(f.signer.sign(next),code('SIGNER_CLOCK_REGRESSION'));
    f.clock.now=NOW;
    const offline=new FreshnessClient({socketPath:socket(f.dir,'missing'),walletId:f.gatewayCheckpoint.walletId,key:randomBytes(32),timeoutMs:100});
    const unavailable=new OfflineSigner(f.domain,{gatewayKey:f.gatewayKey,ownerPublicKey:f.owner.publicKey,proofPrivateKey:f.proof.privateKey,gatewayFreshness:offline,now:()=>f.clock.now});
    try{await assert.rejects(unavailable.sign(next),code('FRESHNESS_UNAVAILABLE'));}finally{unavailable.close();offline.close();}
  }finally{await f.close();}
});

test('signer rechecks a gateway grant after queueing and durable consumption, before emitting proof',async()=>{
  const f=await fixture();
  let release!:()=>void;
  const gate=new Promise<void>(done=>{release=done;});
  try {
    const g=f.grant();
    let blocked!:()=>void;const isBlocked=new Promise<void>(done=>{blocked=done;});
    const realSignerVerify=f.signerClient.verify.bind(f.signerClient);let first=true;
    f.signerClient.verify=async cp=>{const r=await realSignerVerify(cp);if(first){first=false;blocked();await gate;}return r;};
    const earlier=f.domain.run(()=>undefined);await isBlocked;
    let checked!:()=>void;const initialCheck=new Promise<void>(done=>{checked=done;});
    const realGatewayVerify=f.gatewayFreshness.verify.bind(f.gatewayFreshness);
    f.gatewayFreshness.verify=async cp=>{const r=await realGatewayVerify(cp);checked();return r;};
    const signing=f.signer.sign(g);await initialCheck;
    // The first check succeeded, but the grant is now waiting behind another
    // signer operation. An independent gateway transition invalidates its tip.
    await f.gatewayFreshness.advance(f.gatewayCheckpoint,{...f.gatewayCheckpoint,sequence:'1',digest:'e'.repeat(64)});
    release();await earlier;
    await assert.rejects(signing,code('FRESHNESS_DIVERGENCE'));
    assert.equal(f.domain.db.prepare('SELECT COUNT(*) AS n FROM used').get()?.n,1);
    await f.domain.verify();
  }finally{release();await f.close();}
});

test('a grant expiring during the final freshness check stays consumed and produces no proof',async()=>{
  const f=await fixture();
  try {
    const g=f.grant(),realVerify=f.gatewayFreshness.verify.bind(f.gatewayFreshness);let calls=0;
    f.gatewayFreshness.verify=async cp=>{const r=await realVerify(cp);if(++calls===2)f.clock.now=NOW+30_000;return r;};
    await assert.rejects(f.signer.sign(g),code('SIGNER_GRANT_EXPIRED'));
    assert.equal(calls,2);
    assert.equal(f.domain.db.prepare('SELECT COUNT(*) AS n FROM used').get()?.n,1);
    await f.domain.verify();
  }finally{await f.close();}
});
