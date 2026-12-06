// EXPERIMENT ONLY. Independent process/storage, NOT a qualified anti-rollback root.
// Authentication uses Node's standard HMAC-SHA256. These are disposable protocol
// authentication keys, never Monero keys. A joint restore remains vulnerable.
import '../../../scripts/runtime-guard.mjs';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createServer, request } from 'node:http';
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Checkpoint } from '../../../packages/agent-payment-security/src/witness.ts';

export type { Checkpoint };
export class FreshnessError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.name='FreshnessError'; this.code=code; }
}
function reject(code: string): never { throw new FreshnessError(code); }
type Message = Record<string, unknown>;
type Envelope = { message: Message; mac: string };
const hex = (value: unknown, size: number): value is string => typeof value==='string' && new RegExp(`^[a-f0-9]{${size}}$`).test(value);
const opaque = (value: unknown): value is string => typeof value==='string' && /^[A-Za-z0-9_-]{16,128}$/.test(value);
function keyCopy(key: Buffer): Buffer {
  if(!Buffer.isBuffer(key) || key.length!==32) reject('FRESHNESS_INVALID_KEY');
  return Buffer.from(key);
}
function checkpoint(value: unknown): Checkpoint {
  if(!value || typeof value!=='object' || Array.isArray(value)) reject('FRESHNESS_INVALID_CHECKPOINT');
  const p=value as Record<string,unknown>;
  if(Object.keys(p).sort().join(',')!=='digest,sequence,walletId' || !opaque(p.walletId) || !hex(p.digest,64) || typeof p.sequence!=='string' || !/^(0|[1-9][0-9]{0,37})$/.test(p.sequence)) reject('FRESHNESS_INVALID_CHECKPOINT');
  return {walletId:p.walletId,sequence:p.sequence,digest:p.digest};
}
function same(a: Checkpoint,b: Checkpoint): boolean { return a.walletId===b.walletId && a.sequence===b.sequence && a.digest===b.digest; }
function mac(key: Buffer, message: Message): string { return createHmac('sha256',key).update('atara-experimental-freshness-v1\n').update(JSON.stringify(message)).digest('hex'); }
function signed(key: Buffer,message: Message): Envelope { return {message,mac:mac(key,message)}; }
function authentic(key: Buffer,value: unknown): Envelope {
  if(!value || typeof value!=='object' || Array.isArray(value)) reject('FRESHNESS_AUTHENTICATION_FAILED');
  const e=value as Envelope;
  if(Object.keys(e).sort().join(',')!=='mac,message' || !e.message || typeof e.message!=='object' || Array.isArray(e.message) || !hex(e.mac,64) || !timingSafeEqual(Buffer.from(e.mac,'hex'),Buffer.from(mac(key,e.message),'hex'))) reject('FRESHNESS_AUTHENTICATION_FAILED');
  return e;
}
function keyId(key: Buffer): string { return createHmac('sha256',key).update('atara-experimental-key-binding').digest('hex'); }
function protectFile(path: string, create: boolean): string {
  const full=resolve(path); const parent=dirname(full);
  if(create) mkdirSync(parent,{recursive:true,mode:0o700});
  let ancestor=parent;
  while(true) { if(lstatSync(ancestor).isSymbolicLink()) reject('FRESHNESS_UNSAFE_PATH'); const next=dirname(ancestor);if(next===ancestor)break;ancestor=next; }
  if(create) closeSync(openSync(full,'wx',0o600));
  else if(!existsSync(full)) reject('FRESHNESS_NOT_ENROLLED');
  const stat=lstatSync(full);
  if(!stat.isFile() || stat.isSymbolicLink() || stat.nlink!==1 || (process.platform!=='win32' && ((stat.mode&0o077)!==0 || stat.uid!==process.getuid?.()))) reject('FRESHNESS_UNSAFE_PATH');
  return full;
}
function openDatabase(path: string): DatabaseSync {
  const db=new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=10000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
  return db;
}

// Owner-local enrollment only. Existing/missing service state is never enrolled,
// repaired or reset by a client request. Replacing this file is an explicit risk.
export function enrollFreshness(options: {databasePath:string;key:Buffer;initial:Checkpoint}): void {
  const key=keyCopy(options.key), initial=checkpoint(options.initial);
  if(initial.sequence!=='0') reject('FRESHNESS_INITIAL_SEQUENCE_REQUIRED');
  const db=openDatabase(protectFile(options.databasePath,true));
  try {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE tip(singleton INTEGER PRIMARY KEY CHECK(singleton=1), wallet_id TEXT NOT NULL, sequence TEXT NOT NULL, digest TEXT NOT NULL, key_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version=1)) STRICT;
      CREATE TABLE used_requests(request_id TEXT PRIMARY KEY) STRICT;`);
    db.prepare('INSERT INTO tip VALUES(1,?,?,?,?,1)').run(initial.walletId,initial.sequence,initial.digest,keyId(key));
    db.exec('COMMIT');
  } catch(error) { try {db.exec('ROLLBACK');} catch {} throw error; }
  finally { db.close(); key.fill(0); }
}
export type FreshnessReceipt = { checkpoint:Checkpoint; requestId:string; nonce:string; challenge:string; mac:string };
// Authenticity ONLY. A stored receipt is not a freshness proof; consumers must
// obtain a new challenge via FreshnessClient.verify before an exposed action.
export function verifyFreshnessReceipt(value: FreshnessReceipt,keyValue:Buffer):boolean {
  const key=keyCopy(keyValue);
  try {
    const p=checkpoint(value.checkpoint);
    if(!hex(value.requestId,64) || !hex(value.nonce,64) || !hex(value.challenge,64) || !hex(value.mac,64))return false;
    const message={version:1,op:'result',walletId:p.walletId,requestId:value.requestId,nonce:value.nonce,challenge:value.challenge,checkpoint:p};
    return timingSafeEqual(Buffer.from(value.mac,'hex'),Buffer.from(mac(key,message),'hex'));
  } catch{return false;} finally{key.fill(0);}
}
type Pending = {requestId:string;nonce:string;walletId:string;expires:number};

export async function startFreshnessService(options: {
  databasePath:string;socketPath:string;key:Buffer;
  socketMode?:0o600|0o660;
  // Test fault hook, after durable authority COMMIT and before its response.
  afterCommit?:()=>void;
}): Promise<{close:()=>Promise<void>}> {
  const key=keyCopy(options.key), db=openDatabase(protectFile(options.databasePath,false));
  let row: Record<string,unknown>;
  try {
    const found=db.prepare('SELECT * FROM tip WHERE singleton=1').get();
    if(!found || found.version!==1 || found.key_id!==keyId(key)) reject('FRESHNESS_ENROLLMENT_MISMATCH');
    row=found;
    checkpoint({walletId:row.wallet_id,sequence:row.sequence,digest:row.digest});
  } catch(error) {db.close();key.fill(0);throw error;}
  const walletId=String(row.wallet_id), pending=new Map<string,Pending>();
  const tip=():Checkpoint=>{
    const r=db.prepare('SELECT wallet_id,sequence,digest FROM tip WHERE singleton=1').get();
    if(!r) reject('FRESHNESS_NOT_ENROLLED');
    return checkpoint({walletId:r.wallet_id,sequence:r.sequence,digest:r.digest});
  };
  function handle(message: Message): Message {
    if(message.version!==1 || message.walletId!==walletId || !hex(message.requestId,64) || !hex(message.nonce,64)) reject('FRESHNESS_INVALID_MESSAGE');
    const requestId=message.requestId, nonce=message.nonce;
    if(db.prepare('SELECT 1 FROM used_requests WHERE request_id=?').get(requestId)) reject('FRESHNESS_REPLAY');
    if(message.op==='challenge') {
      if(Object.keys(message).sort().join(',')!=='nonce,op,requestId,version,walletId') reject('FRESHNESS_INVALID_MESSAGE');
      for(const [id,p] of pending)if(performance.now()>p.expires)pending.delete(id);
      if(pending.size>=256)reject('FRESHNESS_BUSY');
      if([...pending.values()].some(p=>p.requestId===requestId))reject('FRESHNESS_REPLAY');
      const challenge=randomBytes(32).toString('hex');
      pending.set(challenge,{requestId,nonce,walletId,expires:performance.now()+10_000});
      return {version:1,op:'challenge-result',walletId,requestId,nonce,challenge};
    }
    const p=typeof message.challenge==='string'?pending.get(message.challenge):undefined;
    if(!p || p.requestId!==requestId || p.nonce!==nonce || performance.now()>p.expires)reject('FRESHNESS_CHALLENGE_INVALID');
    // Consume before checking body: even invalid authenticated messages are one-shot.
    pending.delete(String(message.challenge));
    if(message.op!=='verify' && message.op!=='advance')reject('FRESHNESS_INVALID_MESSAGE');
    const keys=message.op==='verify'?'challenge,nonce,op,previous,requestId,version,walletId':'challenge,next,nonce,op,previous,requestId,version,walletId';
    if(Object.keys(message).sort().join(',')!==keys)reject('FRESHNESS_INVALID_MESSAGE');
    const previous=checkpoint(message.previous), next=message.op==='advance'?checkpoint(message.next):previous;
    if(previous.walletId!==walletId || next.walletId!==walletId || (message.op==='advance' && BigInt(next.sequence)!==BigInt(previous.sequence)+1n))reject('FRESHNESS_INVALID_ADVANCE');
    db.exec('BEGIN IMMEDIATE');
    try {
      if(db.prepare('SELECT 1 FROM used_requests WHERE request_id=?').get(requestId))reject('FRESHNESS_REPLAY');
      if(!same(tip(),previous))reject('FRESHNESS_DIVERGENCE');
      if(message.op==='advance') {
        const result=db.prepare('UPDATE tip SET sequence=?,digest=? WHERE singleton=1 AND wallet_id=? AND sequence=? AND digest=?').run(next.sequence,next.digest,walletId,previous.sequence,previous.digest);
        if(result.changes!==1)reject('FRESHNESS_DIVERGENCE');
      }
      db.prepare('INSERT INTO used_requests VALUES(?)').run(requestId);
      db.exec('COMMIT');
    } catch(error) {try {db.exec('ROLLBACK');}catch{}throw error;}
    options.afterCommit?.();
    return {version:1,op:'result',walletId,requestId,nonce,challenge:message.challenge,checkpoint:next};
  }
  const server=createServer((req,res)=>{
    if(req.method!=='POST' || req.url!=='/freshness') {res.writeHead(404);res.end();return;}
    let body='',oversize=false;
    req.setTimeout(2_000,()=>req.destroy());
    req.on('data',(data:Buffer)=>{body+=data.toString('utf8');if(Buffer.byteLength(body)>8_192){oversize=true;req.destroy();}});
    req.on('end',()=>{
      if(oversize)return;
      let authenticated:Message|undefined;
      try {
        authenticated=authentic(key,JSON.parse(body)).message;
        const result=handle(authenticated);
        res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(signed(key,result)));
      } catch(error) {
        const code=error instanceof FreshnessError?error.code:'FRESHNESS_STORAGE_UNAVAILABLE';
        if(!authenticated) {res.writeHead(403);res.end();return;}
        res.writeHead(409,{'content-type':'application/json'});res.end(JSON.stringify(signed(key,{version:1,op:'error',requestId:authenticated.requestId,nonce:authenticated.nonce,code})));
      }
    });
  });
  server.on('clientError',(_error,socket)=>socket.destroy());
  try {
    await new Promise<void>((done,failed)=>{server.once('error',failed);server.listen(options.socketPath,done);});
    if(process.platform!=='win32')chmodSync(options.socketPath,options.socketMode??0o600);
  }
  catch(error){db.close();key.fill(0);throw error;}
  return {close:async()=>{await new Promise<void>((done,failed)=>server.close(error=>error?failed(error):done()));db.close();key.fill(0);}};
}

export class FreshnessClient {
  #socketPath:string;#walletId:string;#key:Buffer;#timeoutMs:number;
  constructor(options:{socketPath:string;walletId:string;key:Buffer;timeoutMs?:number}) {
    if(!opaque(options.walletId))reject('FRESHNESS_INVALID_WALLET');
    if(options.timeoutMs!==undefined && (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs<1 || options.timeoutMs>30_000))reject('FRESHNESS_INVALID_TIMEOUT');
    this.#socketPath=options.socketPath;this.#walletId=options.walletId;this.#key=keyCopy(options.key);this.#timeoutMs=options.timeoutMs??2_000;
  }
  close():void {this.#key.fill(0);}
  async #exchange(message:Message):Promise<Message> {
    const payload=JSON.stringify(signed(this.#key,message));
    let raw:string;
    try {
      raw=await new Promise<string>((done,failed)=>{
        const req=request({socketPath:this.#socketPath,path:'/freshness',method:'POST',headers:{'content-type':'application/json','content-length':Buffer.byteLength(payload)},agent:false},res=>{
          let body='';res.on('data',(chunk:Buffer)=>{body+=chunk.toString('utf8');if(Buffer.byteLength(body)>8_192)res.destroy(new Error('oversize'));});
          res.once('error',failed);res.once('end',()=>done(body));
        });req.once('error',failed);req.setTimeout(this.#timeoutMs,()=>req.destroy(new Error('timeout')));req.end(payload);
      });
    } catch {reject('FRESHNESS_UNAVAILABLE');}
    let response:Message;
    try {response=authentic(this.#key,JSON.parse(raw)).message;}catch {reject('FRESHNESS_RESPONSE_AUTHENTICATION_FAILED');}
    if(response.version!==1 || response.requestId!==message.requestId || response.nonce!==message.nonce)reject('FRESHNESS_RESPONSE_MISMATCH');
    if(response.op==='error')reject(typeof response.code==='string'?response.code:'FRESHNESS_PROTOCOL_ERROR');
    return response;
  }
  async #act(previousValue:Checkpoint,nextValue?:Checkpoint):Promise<FreshnessReceipt> {
    const previous=checkpoint(previousValue),next=nextValue===undefined?undefined:checkpoint(nextValue);
    if(previous.walletId!==this.#walletId || (next && next.walletId!==this.#walletId))reject('FRESHNESS_WALLET_BINDING_MISMATCH');
    const requestId=randomBytes(32).toString('hex'),nonce=randomBytes(32).toString('hex');
    const common={version:1,walletId:this.#walletId,requestId,nonce};
    const challengeResponse=await this.#exchange({...common,op:'challenge'});
    if(challengeResponse.op!=='challenge-result' || challengeResponse.walletId!==this.#walletId || !hex(challengeResponse.challenge,64))reject('FRESHNESS_PROTOCOL_ERROR');
    const challenge=challengeResponse.challenge;
    const message:Message=next?{...common,op:'advance',challenge,previous,next}:{...common,op:'verify',challenge,previous};
    const response=await this.#exchange(message);
    if(response.op!=='result' || response.walletId!==this.#walletId || response.challenge!==challenge || !same(checkpoint(response.checkpoint),next??previous))reject('FRESHNESS_RESPONSE_MISMATCH');
    return {checkpoint:next??previous,requestId,nonce,challenge,mac:mac(this.#key,response)};
  }
  verify(current:Checkpoint):Promise<FreshnessReceipt> {return this.#act(current);}
  advance(previous:Checkpoint,next:Checkpoint):Promise<FreshnessReceipt> {return this.#act(previous,next);}
}
