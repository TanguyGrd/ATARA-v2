import { join } from 'node:path';
import { fail, parsePayment } from '../../packages/protocol/src/index.ts';
import { paymentDigest } from '../../packages/privacy-infrastructure/src/index.ts';
import { simulationStore } from '../../tests/support/simulation-witness.ts';
import type { SimulationPaymentStore } from '../../tests/support/simulation-witness.ts';
import { FakeMoneroWalletRpcAdapter, assertPrepared } from './adapter/index.ts';
import type { PreparedTransfer, FakeTransferStatus } from './adapter/index.ts';
import { GuardedDomain } from './domain.ts';
import { makeGrant, makeOwnerApproval, verifyProof } from './signer.ts';
import type { OwnerApproval } from './signer.ts';

export const GATEWAY_SCHEMA=`CREATE TABLE jobs(request_id TEXT PRIMARY KEY,agent_id TEXT NOT NULL,prepared TEXT NOT NULL,approval TEXT,status TEXT NOT NULL,tx_hash TEXT) STRICT;`;
export type OfflineReceipt={mode:'offline-fake';requestId:string;status:string;txHash:string|null};
export class OfflineGateway {
  readonly store:SimulationPaymentStore;
  readonly adapter:FakeMoneroWalletRpcAdapter;
  #domain:GuardedDomain;
  #key:Buffer;
  #proofPublicKey:string;
  #sign:(grant:unknown)=>Promise<unknown>;
  #now:()=>number;
  constructor(options:{domain:GuardedDomain;store:SimulationPaymentStore;adapter:FakeMoneroWalletRpcAdapter;gatewayKey:Buffer;proofPublicKey:string;sign:(grant:unknown)=>Promise<unknown>;now?:()=>number}) {
    this.#domain=options.domain;this.store=options.store;this.adapter=options.adapter;
    this.#key=Buffer.from(options.gatewayKey);this.#proofPublicKey=options.proofPublicKey;
    this.#sign=options.sign;this.#now=options.now??Date.now;
  }
  async prepare(token:string,value:unknown):Promise<PreparedTransfer> {
    const p=parsePayment(value);
    const result=await this.#domain.run(()=>{
      // Authenticate before consulting the wallet: otherwise insufficient-funds
      // errors provide an unauthenticated oracle for its confidential balance.
      if(this.store.authenticate(token)!==p.agentId)fail('AGENT_BINDING_MISMATCH');
      const prepared=this.adapter.prepare(p);
      if(this.#domain.db.prepare('SELECT 1 FROM jobs WHERE request_id=?').get(prepared.request.requestId))fail('DUPLICATE_PAYMENT',409);
      this.#domain.db.prepare("INSERT INTO jobs VALUES (?,?,?,NULL,'prepared',NULL)").run(prepared.request.requestId,prepared.request.agentId,JSON.stringify(prepared));
      return prepared;
    });return result.value;
  }
  #job(requestId:string) {
    const row=this.#domain.db.prepare('SELECT * FROM jobs WHERE request_id=?').get(requestId);
    if(!row)fail('PAYMENT_NOT_FOUND',404);return row;
  }
  // Owner CLI only. No owner/approve/revoke route exists in the agent server.
  async review(requestId:string,reviewedDigest:string,ownerPrivateKey:string,accept:boolean):Promise<void> {
    await this.#domain.run(()=>{
      const row=this.#job(requestId),p=assertPrepared(JSON.parse(String(row.prepared)));
      if(row.status!=='prepared')fail('REVIEW_NOT_PENDING',409);
      if(reviewedDigest!==p.intentDigest)fail('APPROVAL_DIGEST_MISMATCH');
      if(!accept){this.#domain.db.prepare("UPDATE jobs SET status='failed' WHERE request_id=?").run(requestId);return;}
      const approval=makeOwnerApproval(p,ownerPrivateKey);
      this.store.approve(p.request,paymentDigest(p.request),this.#now());
      this.#domain.db.prepare("UPDATE jobs SET approval=?,status='approved' WHERE request_id=?").run(JSON.stringify(approval),requestId);
    });
  }
  async execute(token:string,requestId:string):Promise<OfflineReceipt> {
    const {value,checkpoint}=await this.#domain.run(()=>{
      const row=this.#job(requestId);
      if(this.store.authenticate(token)!==row.agent_id)fail('AGENT_BINDING_MISMATCH');
      if(!['prepared','approved'].includes(String(row.status)))fail('EXECUTION_ALREADY_ATTEMPTED',409);
      const prepared=assertPrepared(JSON.parse(String(row.prepared)));
      this.store.reserve(token,prepared.request,this.#now());
      this.#domain.db.prepare("UPDATE jobs SET status='authorized' WHERE request_id=?").run(requestId);
      return {prepared,approval:row.approval===null?null:JSON.parse(String(row.approval)) as OwnerApproval};
    });
    // A failure from here leaves 'authorized' and a held reservation. It is
    // deliberately never auto-retried: signer/submission outcome may be unknown.
    const grant=makeGrant(value.prepared,checkpoint,value.approval,this.#key,this.#now());
    const proof=await this.#sign(grant);
    const verifiedProof=verifyProof(proof,value.prepared,this.#proofPublicKey);
    const result=await this.#domain.run(()=>{
      const row=this.#job(requestId);
      if(row.status!=='authorized')fail('EXECUTION_ALREADY_ATTEMPTED',409);
      const current=this.#domain.snapshot();
      if(current.walletId!==checkpoint.walletId||current.sequence!==checkpoint.sequence||current.digest!==checkpoint.digest)fail('AUTHORIZATION_STATE_CHANGED',503);
      const receipt=this.adapter.submit(value.prepared,{intentDigest:verifiedProof.intentDigest,signed_txset:verifiedProof.signed_txset});
      this.#domain.db.prepare('UPDATE jobs SET status=?,tx_hash=? WHERE request_id=?').run(receipt.status,receipt.txHash,requestId);
      this.#record(requestId,receipt.status);
      return this.#receipt(requestId);
    });return result.value;
  }
  #record(requestId:string,status:FakeTransferStatus):void {
    if(status==='completed')this.store.complete(requestId,`mock:${requestId}`);
    else if(status==='unknown'||status==='failed')this.store.markUnknown(requestId);
  }
  #receipt(requestId:string):OfflineReceipt {
    const row=this.#job(requestId);
    return {mode:'offline-fake',requestId,status:row.status==='authorized'?'unknown':String(row.status),txHash:row.tx_hash===null?null:String(row.tx_hash)};
  }
  async status(token:string,requestId:string):Promise<OfflineReceipt> {
    await this.#domain.verify();const row=this.#job(requestId);
    if(this.store.authenticate(token)!==row.agent_id)fail('AGENT_BINDING_MISMATCH');
    return this.#receipt(requestId);
  }
  async confirmFictitiously(requestId:string):Promise<OfflineReceipt> {
    return (await this.#domain.run(()=>{
      const row=this.#job(requestId);
      if(row.status!=='pending')fail('NO_PENDING_FAKE_TRANSACTION',409);
      const p=assertPrepared(JSON.parse(String(row.prepared))),txHash=String(row.tx_hash);
      this.adapter.simulateConfirmation(txHash);
      const status=this.adapter.observe(p,txHash);
      this.#domain.db.prepare('UPDATE jobs SET status=? WHERE request_id=?').run(status,requestId);
      this.#record(requestId,status);return this.#receipt(requestId);
    })).value;
  }
  close():void {this.store.close();this.adapter.close();this.#domain.close();this.#key.fill(0);}
}
export function openCore(directory:string):SimulationPaymentStore {return simulationStore(join(directory,'ledger'));}
export function gatewayFiles(directory:string):string[] {return [join(directory,'ledger','payments.sqlite'),join(directory,'independent-test-witness','tip.sqlite'),join(directory,'wallet.sqlite')];}
