import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { enrollFreshness, startFreshnessService, FreshnessClient, verifyFreshnessReceipt } from '../experiments/offline-monero/freshness/index.ts';
import type { Checkpoint } from '../experiments/offline-monero/freshness/index.ts';

function temporary() {const dir=mkdtempSync(join(tmpdir(),'atara-freshness-'));return {dir,cleanup:()=>rmSync(dir,{recursive:true,force:true})};}
function socketPath(dir:string) {return process.platform==='win32'?`\\\\.\\pipe\\atara-freshness-${randomUUID()}`:join(dir,'f.sock');}
const walletId='opaque-wallet-0001';
const initial:Checkpoint={walletId,sequence:'0',digest:'0'.repeat(64)};
const advanced:Checkpoint={walletId,sequence:'1',digest:'a'.repeat(64)};
function hasCode(code:string) {return (e:unknown)=>e instanceof Error && e.message===code;}
async function fixture() {
  const t=temporary(),databasePath=join(t.dir,'authority.sqlite'),path=socketPath(t.dir),key=randomBytes(32);
  enrollFreshness({databasePath,key,initial});
  const service=await startFreshnessService({databasePath,socketPath:path,key});
  const client=new FreshnessClient({socketPath:path,key,walletId});
  return {...t,databasePath,path,key,service,client};
}

test('experimental freshness authenticates an opaque enrolled wallet and durable CAS receipts',async()=>{
  const f=await fixture();
  try {
    const verified=await f.client.verify(initial);
    assert(verifyFreshnessReceipt(verified,f.key));
    assert(!verifyFreshnessReceipt({...verified,checkpoint:advanced},f.key));
    const receipt=await f.client.advance(initial,advanced);
    assert.deepEqual(receipt.checkpoint,advanced);assert(verifyFreshnessReceipt(receipt,f.key));
    await assert.rejects(f.client.verify(initial),hasCode('FRESHNESS_DIVERGENCE'));
    await assert.rejects(f.client.advance(initial,advanced),hasCode('FRESHNESS_DIVERGENCE'));
    await assert.rejects(f.client.advance(advanced,{...advanced,sequence:'3'}),hasCode('FRESHNESS_INVALID_ADVANCE'));
    const wrong=new FreshnessClient({socketPath:f.path,key:randomBytes(32),walletId});
    await assert.rejects(wrong.verify(advanced),hasCode('FRESHNESS_RESPONSE_AUTHENTICATION_FAILED'));wrong.close();
    await assert.rejects(f.client.verify({...advanced,walletId:'other-wallet-0002'}),hasCode('FRESHNESS_WALLET_BINDING_MISMATCH'));
  } finally {f.client.close();await f.service.close();f.cleanup();}
});

test('independent concurrent copies cannot both advance the same previous authority state',async()=>{
  const f=await fixture();
  try {
    const results=await Promise.allSettled(Array.from({length:20},(_,i)=>f.client.advance(initial,{...advanced,digest:i.toString(16).padStart(64,'0')})));
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert(results.filter(r=>r.status==='rejected').every(r=>r.reason.message==='FRESHNESS_DIVERGENCE'));
    const db=new DatabaseSync(f.databasePath,{readOnly:true});
    const state=db.prepare('SELECT sequence FROM tip').get();db.close();assert.equal(state?.sequence,'1');
  } finally {f.client.close();await f.service.close();f.cleanup();}
});

test('freshness detects independent restores; joint restore is an explicit vulnerable negative control',async()=>{
  const f=await fixture();let service=f.service;
  try {
    const backup=join(f.dir,'old-authority.sqlite');copyFileSync(f.databasePath,backup);
    await f.client.advance(initial,advanced);
    // Gateway/signing domain restored alone: authority is still ahead.
    await assert.rejects(f.client.verify(initial),hasCode('FRESHNESS_DIVERGENCE'));
    await service.close();
    copyFileSync(backup,f.databasePath);service=await startFreshnessService({databasePath:f.databasePath,socketPath:f.path,key:f.key});
    // Authority restored alone: caller's checkpoint is ahead.
    await assert.rejects(f.client.verify(advanced),hasCode('FRESHNESS_DIVERGENCE'));
    // BOTH restorable domains restored: no external root exists to detect this.
    assert.deepEqual((await f.client.verify(initial)).checkpoint,initial);
    // This deliberately proves the prototype must never qualify production.
    await f.client.advance(initial,advanced);
  } finally {f.client.close();await service.close();f.cleanup();}
});

test('freshness partial restore and missing authority fail closed without re-enrollment',async()=>{
  const f=await fixture();await f.client.advance(initial,advanced);await f.service.close();
  let service:Awaited<ReturnType<typeof startFreshnessService>>|undefined;
  try {
    const db=new DatabaseSync(f.databasePath);db.prepare('UPDATE tip SET digest=?').run(initial.digest);db.close();
    service=await startFreshnessService({databasePath:f.databasePath,socketPath:f.path,key:f.key});
    await assert.rejects(f.client.verify(advanced),hasCode('FRESHNESS_DIVERGENCE'));
    await service.close();service=undefined;
    const absent=join(f.dir,'absent.sqlite');
    await assert.rejects(startFreshnessService({databasePath:absent,socketPath:f.path,key:f.key}),hasCode('FRESHNESS_NOT_ENROLLED'));
    assert(!existsSync(absent));
    assert.throws(()=>enrollFreshness({databasePath:f.databasePath,key:f.key,initial}));
  } finally {f.client.close();if(service)await service.close();f.cleanup();}
});

function envelope(key:Buffer,message:Record<string,unknown>) {return {message,mac:createHmac('sha256',key).update('atara-experimental-freshness-v1\n').update(JSON.stringify(message)).digest('hex')};}
async function raw(socket:string,value:unknown):Promise<{status:number;value:any}> {
  return new Promise((done,failed)=>{const req=request({socketPath:socket,path:'/freshness',method:'POST',agent:false},res=>{let body='';res.on('data',(c:Buffer)=>{body+=c.toString();});res.on('end',()=>done({status:res.statusCode??0,value:body?JSON.parse(body):null}));});req.on('error',failed);req.end(JSON.stringify(value));});
}
test('authenticated requests and challenge responses cannot be reused, even after restart',async()=>{
  const f=await fixture();let service=f.service;
  try {
    const common={version:1,walletId,requestId:randomBytes(32).toString('hex'),nonce:randomBytes(32).toString('hex')};
    const challengePacket=envelope(f.key,{...common,op:'challenge'});
    const challenge=await raw(f.path,challengePacket);assert.equal(challenge.status,200);
    assert.equal((await raw(f.path,challengePacket)).value.message.code,'FRESHNESS_REPLAY');
    const packet=envelope(f.key,{...common,op:'advance',challenge:challenge.value.message.challenge,previous:initial,next:advanced});
    assert.equal((await raw(f.path,packet)).status,200);
    assert.equal((await raw(f.path,packet)).value.message.code,'FRESHNESS_REPLAY');
    await service.close();service=await startFreshnessService({databasePath:f.databasePath,socketPath:f.path,key:f.key});
    assert.equal((await raw(f.path,packet)).value.message.code,'FRESHNESS_REPLAY');
    assert.equal((await raw(f.path,challengePacket)).value.message.code,'FRESHNESS_REPLAY');
    const authFailed=await raw(f.path,{...packet,mac:'f'.repeat(64)});assert.equal(authFailed.status,403);
  } finally {f.client.close();await service.close();f.cleanup();}
});

test('authority commit before a lost response consumes state and forces reconciliation',async()=>{
  const t=temporary(),databasePath=join(t.dir,'authority.sqlite'),path=socketPath(t.dir),key=randomBytes(32);
  enrollFreshness({databasePath,key,initial});
  const service=await startFreshnessService({databasePath,socketPath:path,key,afterCommit:()=>{throw new Error('injected response failure');}});
  const client=new FreshnessClient({socketPath:path,key,walletId});
  try {
    await assert.rejects(client.advance(initial,advanced),hasCode('FRESHNESS_STORAGE_UNAVAILABLE'));
    await assert.rejects(client.verify(initial),hasCode('FRESHNESS_DIVERGENCE'));
  } finally {client.close();await service.close();t.cleanup();}
});

test('a forged or recorded authority response never establishes fresh state',async()=>{
  const t=temporary(),path=socketPath(t.dir),key=randomBytes(32);
  let replay=false;
  const common={version:1,op:'challenge-result',walletId,requestId:'b'.repeat(64),nonce:'c'.repeat(64),challenge:'d'.repeat(64)};
  const server=createServer((_req,res)=>{res.writeHead(200);res.end(JSON.stringify(replay?envelope(key,common):{message:common,mac:'f'.repeat(64)}));});
  await new Promise<void>(done=>server.listen(path,done));
  const client=new FreshnessClient({socketPath:path,key,walletId});
  try {
    await assert.rejects(client.verify(initial),hasCode('FRESHNESS_RESPONSE_AUTHENTICATION_FAILED'));
    replay=true;
    await assert.rejects(client.verify(initial),hasCode('FRESHNESS_RESPONSE_MISMATCH'));
  } finally {client.close();await new Promise<void>(done=>server.close(()=>done()));t.cleanup();}
});

test('actual authority process crash after durable CAS leaves old callers blocked',async()=>{
  const t=temporary(),databasePath=join(t.dir,'authority.sqlite'),path=socketPath(t.dir),key=randomBytes(32);
  enrollFreshness({databasePath,key,initial});
  const child=spawn(process.execPath,['tests/helpers/freshness-crash.ts',databasePath,path,key.toString('hex')],{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});
  let diagnostics='';child.stderr.on('data',(c:Buffer)=>{diagnostics+=c.toString();});
  await new Promise<void>((ready,failed)=>{
    const timeout=setTimeout(()=>{child.kill();failed(new Error('freshness crash child startup timed out'));},8_000);
    child.stdout.on('data',(c:Buffer)=>{if(c.toString().includes('READY')){clearTimeout(timeout);ready();}});
    child.once('error',e=>{clearTimeout(timeout);failed(e);});
    child.once('exit',code=>{clearTimeout(timeout);if(code!==73)failed(new Error(`child exited ${code}: ${diagnostics}`));});
  });
  const client=new FreshnessClient({socketPath:path,key,walletId,timeoutMs:3_000});
  let service:Awaited<ReturnType<typeof startFreshnessService>>|undefined;
  try {
    const exited=once(child,'exit');await assert.rejects(client.advance(initial,advanced),hasCode('FRESHNESS_UNAVAILABLE'));assert.equal((await exited)[0],73);
    // A Unix socket pathname survives SIGKILL/exit, and is owner-cleaned in test.
    if(process.platform!=='win32')rmSync(path,{force:true});
    service=await startFreshnessService({databasePath,socketPath:path,key});
    await assert.rejects(client.verify(initial),hasCode('FRESHNESS_DIVERGENCE'));
    assert.deepEqual((await client.verify(advanced)).checkpoint,advanced);
    await service.close();service=undefined;
    await assert.rejects(client.verify(advanced),hasCode('FRESHNESS_UNAVAILABLE'));
  } finally {child.kill();client.close();if(service)await service.close();t.cleanup();}
});
