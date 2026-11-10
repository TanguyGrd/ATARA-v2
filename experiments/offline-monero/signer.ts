// EXPERIMENT ONLY. The Ed25519 envelope authenticates a deliberately invalid
// fake transaction artifact. It is NOT a Monero signature or spend key.
import '../../scripts/runtime-guard.mjs';
import { createHmac, createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify, timingSafeEqual } from 'node:crypto';
import { authorize } from '../../packages/agent-payment-security/src/engine.ts';
import { atomic, fail, parsePolicy, time } from '../../packages/protocol/src/index.ts';
import type { Checkpoint } from '../../packages/agent-payment-security/src/witness.ts';
import type { PreparedTransfer } from './adapter/index.ts';
import { assertPrepared } from './adapter/index.ts';
import type { GuardedDomain } from './domain.ts';
import type { FreshnessClient } from './freshness/index.ts';

export const SIGNER_SCHEMA = `
  CREATE TABLE ownerpolicies(id TEXT PRIMARY KEY,document TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))) STRICT;
  CREATE TABLE used(request_id TEXT PRIMARY KEY,payment_id TEXT UNIQUE NOT NULL,nonce TEXT UNIQUE NOT NULL,digest TEXT UNIQUE NOT NULL,cost TEXT NOT NULL,policy_id TEXT NOT NULL,reserved_at INTEGER NOT NULL) STRICT;
  CREATE TABLE signer_clock(singleton INTEGER PRIMARY KEY CHECK(singleton=1),last_clock INTEGER NOT NULL) STRICT;
  INSERT INTO signer_clock VALUES(1,0);
`;
export type OwnerApproval = Readonly<{ intentDigest:string; expiresAt:number; signature:string }>;
export type OfflineGrant = Readonly<{version:1;prepared:PreparedTransfer;checkpoint:Checkpoint;approval:OwnerApproval|null;issuedAt:number;expiresAt:number;mac:string}>;
export type FakeProof = Readonly<{intentDigest:string;signed_txset:string;signature:string}>;
const GRANT_TTL_MS=30_000;

function record(value:unknown,keys:readonly string[],code='INVALID_SIGNER_SCHEMA'):Record<string,unknown> {
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.getPrototypeOf(value)!==Object.prototype) fail(code,400);
  const r=value as Record<string,unknown>;
  if(Object.keys(r).length!==keys.length || Object.keys(r).some(k=>!keys.includes(k))) fail(code,400);
  return r;
}
function hex(value:unknown,length:number):value is string {return typeof value==='string' && new RegExp(`^[a-f0-9]{${length}}$`).test(value);}
function signature(value:unknown):value is string {return typeof value==='string' && /^[A-Za-z0-9_-]{86}$/.test(value);}
function checkpoint(value:unknown):Checkpoint {
  const c=record(value,['walletId','sequence','digest']);
  if(typeof c.walletId!=='string' || !/^[A-Za-z0-9_-]{16,128}$/.test(c.walletId) || typeof c.sequence!=='string' || !/^(0|[1-9][0-9]{0,37})$/.test(c.sequence) || !hex(c.digest,64)) fail('INVALID_SIGNER_CHECKPOINT',400);
  return Object.freeze({walletId:c.walletId,sequence:c.sequence,digest:c.digest});
}
function approval(value:unknown):OwnerApproval|null {
  if(value===null)return null;
  const a=record(value,['intentDigest','expiresAt','signature']);
  if(!hex(a.intentDigest,64) || !time(a.expiresAt) || !signature(a.signature)) fail('INVALID_OWNER_APPROVAL',403);
  return Object.freeze({intentDigest:a.intentDigest,expiresAt:a.expiresAt,signature:a.signature});
}
function ownerMessage(intentDigest:string,expiresAt:number):Buffer {return Buffer.from(JSON.stringify(['atara-offline-owner-v1',intentDigest,expiresAt]));}
function proofMessage(intentDigest:string,signedTxset:string):Buffer {return Buffer.from(JSON.stringify(['atara-offline-proof-v1',intentDigest,signedTxset]));}
function grantMac(prepared:PreparedTransfer,tip:Checkpoint,a:OwnerApproval|null,issuedAt:number,expiresAt:number,key:Buffer):string {
  if(!Buffer.isBuffer(key) || key.length!==32) fail('INVALID_SIGNER_KEY',503);
  return createHmac('sha256',key).update(JSON.stringify(['atara-offline-grant-v1',prepared,tip,a,issuedAt,expiresAt])).digest('hex');
}
function verifyEd25519(message:Buffer,signatureText:string,publicKey:string):boolean {
  try {
    const key=createPublicKey(publicKey);
    return key.asymmetricKeyType==='ed25519' && cryptoVerify(null,message,key,Buffer.from(signatureText,'base64url'));
  } catch {return false;}
}
function signEd25519(message:Buffer,privateKey:string):string {
  const key=createPrivateKey(privateKey);
  if(key.asymmetricKeyType!=='ed25519') fail('INVALID_SIGNER_KEY',503);
  return cryptoSign(null,message,key).toString('base64url');
}
export function makeOwnerApproval(preparedValue:unknown,privateKey:string):OwnerApproval {
  const prepared=assertPrepared(preparedValue),expiresAt=prepared.request.expiresAt;
  return Object.freeze({intentDigest:prepared.intentDigest,expiresAt,signature:signEd25519(ownerMessage(prepared.intentDigest,expiresAt),privateKey)});
}
export function makeGrant(preparedValue:unknown,checkpointValue:Checkpoint,approvalValue:OwnerApproval|null,key:Buffer,now:number):OfflineGrant {
  const prepared=assertPrepared(preparedValue),tip=checkpoint(checkpointValue),a=approval(approvalValue);
  if(!time(now) || now<prepared.request.createdAt || now>=prepared.request.expiresAt)fail('REQUEST_INACTIVE');
  const expiresAt=Math.min(prepared.request.expiresAt,now+GRANT_TTL_MS);
  return Object.freeze({version:1,prepared,checkpoint:tip,approval:a,issuedAt:now,expiresAt,mac:grantMac(prepared,tip,a,now,expiresAt,key)});
}
function parseGrant(value:unknown,key:Buffer):OfflineGrant {
  const g=record(value,['version','prepared','checkpoint','approval','issuedAt','expiresAt','mac']);
  const prepared=assertPrepared(g.prepared),tip=checkpoint(g.checkpoint),a=approval(g.approval);
  if(g.version!==1 || !time(g.issuedAt) || !time(g.expiresAt) || g.expiresAt<=g.issuedAt || g.expiresAt-g.issuedAt>GRANT_TTL_MS || g.expiresAt>prepared.request.expiresAt || !hex(g.mac,64))fail('INVALID_SIGNER_GRANT',403);
  const expected=grantMac(prepared,tip,a,g.issuedAt,g.expiresAt,key);
  if(!timingSafeEqual(Buffer.from(g.mac,'hex'),Buffer.from(expected,'hex')))fail('SIGNER_GRANT_AUTHENTICATION_FAILED',403);
  return Object.freeze({version:1,prepared,checkpoint:tip,approval:a,issuedAt:g.issuedAt,expiresAt:g.expiresAt,mac:g.mac});
}
export function verifyProof(value:unknown,preparedValue:unknown,publicKey:string):FakeProof {
  const prepared=assertPrepared(preparedValue),p=record(value,['intentDigest','signed_txset','signature']);
  if(p.intentDigest!==prepared.intentDigest || p.signed_txset!==`fake-signed:${prepared.intentDigest}` || !signature(p.signature) || !verifyEd25519(proofMessage(prepared.intentDigest,p.signed_txset),p.signature,publicKey))fail('INVALID_FAKE_PROOF',403);
  return Object.freeze({intentDigest:p.intentDigest,signed_txset:p.signed_txset,signature:p.signature});
}

export class OfflineSigner {
  #domain:GuardedDomain;#key:Buffer;#ownerPublicKey:string;#proofPrivateKey:string;#freshness:FreshnessClient;#now:()=>number;
  constructor(domain:GuardedDomain,config:{gatewayKey:Buffer;ownerPublicKey:string;proofPrivateKey:string;gatewayFreshness:FreshnessClient;now?:()=>number}) {
    if(!Buffer.isBuffer(config.gatewayKey) || config.gatewayKey.length!==32)fail('INVALID_SIGNER_KEY',503);
    if(createPublicKey(config.ownerPublicKey).asymmetricKeyType!=='ed25519' || createPrivateKey(config.proofPrivateKey).asymmetricKeyType!=='ed25519')fail('INVALID_SIGNER_KEY',503);
    this.#domain=domain;this.#key=Buffer.from(config.gatewayKey);this.#ownerPublicKey=config.ownerPublicKey;this.#proofPrivateKey=config.proofPrivateKey;this.#freshness=config.gatewayFreshness;this.#now=config.now??Date.now;
  }
  async sign(value:unknown):Promise<FakeProof> {
    const g=parseGrant(value,this.#key),p=g.prepared.request;
    // An authentic old grant is insufficient: check the current independent tip.
    // No authority response is cached, and connection loss never falls back.
    await this.#freshness.verify(g.checkpoint);
    await this.#domain.run(()=>{
      const now=this.#now();
      const clock=this.#domain.db.prepare('SELECT last_clock FROM signer_clock WHERE singleton=1').get();
      if(!time(now) || !clock || now<Number(clock.last_clock))fail('SIGNER_CLOCK_REGRESSION',503);
      this.#domain.db.prepare('UPDATE signer_clock SET last_clock=? WHERE singleton=1').run(now);
      if(now<g.issuedAt || now>=g.expiresAt)fail('SIGNER_GRANT_EXPIRED');
      if(this.#domain.db.prepare('SELECT 1 FROM used WHERE request_id=? OR payment_id=? OR nonce=? OR digest=?').get(p.requestId,p.paymentId,p.nonce,g.prepared.intentDigest))fail('SIGNER_INTENT_ALREADY_USED',409);
      const stored=this.#domain.db.prepare('SELECT document,revoked FROM ownerpolicies WHERE id=?').get(p.policyId);
      if(!stored)fail('SIGNER_POLICY_NOT_FOUND');
      const policy=parsePolicy(JSON.parse(String(stored.document)));
      let spentTotal=0n,spentDay=0n;
      for(const row of this.#domain.db.prepare('SELECT cost,reserved_at FROM used WHERE policy_id=?').iterate(p.policyId)) {
        const cost=atomic(row.cost);spentTotal+=cost;
        if(Math.floor(Number(row.reserved_at)/86_400_000)===Math.floor(now/86_400_000))spentDay+=cost;
      }
      const a=g.approval;
      let approved=false;
      if(a!==null) {
        if(a.intentDigest!==g.prepared.intentDigest || a.expiresAt>p.expiresAt || now>=a.expiresAt || !verifyEd25519(ownerMessage(a.intentDigest,a.expiresAt),a.signature,this.#ownerPublicKey))fail('INVALID_OWNER_APPROVAL');
        approved=true;
      }
      authorize(p,policy,{now,revoked:stored.revoked!==0,approved,spentTotal,spentDay});
      this.#domain.db.prepare('INSERT INTO used VALUES(?,?,?,?,?,?,?)').run(p.requestId,p.paymentId,p.nonce,g.prepared.intentDigest,(BigInt(p.amountAtomic)+BigInt(p.maxFeeAtomic)).toString(),p.policyId,now);
    });
    // The one-shot consumption and independent CAS must both finish first.
    // Failure afterwards leaves it consumed; no automatic re-signing/retry.
    // A grant checked before joining the signer queue can become stale while
    // another operation runs. Recheck after consumption, immediately before
    // emitting any proof. This is not a distributed atomic commit: revocation
    // after the decision cannot retroactively cancel an already issued proof.
    await this.#freshness.verify(g.checkpoint);
    const after=this.#now();
    const afterClock=this.#domain.db.prepare('SELECT last_clock FROM signer_clock WHERE singleton=1').get();
    if(!time(after) || !afterClock || after<Number(afterClock.last_clock))fail('SIGNER_CLOCK_REGRESSION',503);
    if(after<g.issuedAt || after>=g.expiresAt)fail('SIGNER_GRANT_EXPIRED');
    const signedTxset=`fake-signed:${g.prepared.intentDigest}`;
    return Object.freeze({intentDigest:g.prepared.intentDigest,signed_txset:signedTxset,signature:signEd25519(proofMessage(g.prepared.intentDigest,signedTxset),this.#proofPrivateKey)});
  }
  close():void {this.#key.fill(0);}
}
