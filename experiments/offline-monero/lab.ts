import '../../scripts/runtime-guard.mjs';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GuardedDomain } from './domain.ts';
import { FreshnessClient, enrollFreshness, startFreshnessService } from './freshness/index.ts';
import { GATEWAY_SCHEMA, OfflineGateway, openCore, gatewayFiles } from './gateway.ts';
import { SIGNER_SCHEMA, OfflineSigner } from './signer.ts';
import { installSignerLimits } from './signer-limits.ts';
import { FakeMoneroWalletRpcAdapter } from './adapter/index.ts';
import { callLocal, serveLocal } from './ipc.ts';
import { parsePolicy, fail } from '../../packages/protocol/src/index.ts';

type Config={walletId:string;signerWalletId:string;gatewaySocket:string;signerSocket:string;gatewayFreshSocket:string;signerFreshSocket:string};
const read=(root:string,domain:string,name:string)=>readFileSync(join(root,domain,name),'utf8');
const key=(root:string,domain:string,name:string)=>Buffer.from(read(root,domain,name),'hex');
const config=(root:string,domain:string)=>JSON.parse(read(root,domain,'config.json')) as Config;
const put=(root:string,domain:string,name:string,data:string)=>writeFileSync(join(root,domain,name),data,{mode:0o600,flag:'wx'});
export function labConfig(root:string):Config {return config(root,'gateway');}
export function setupLab(rootValue:string,fixedSockets=false):void {
  const root=resolve(rootValue);
  if(existsSync(join(root,'gateway','config.json')))fail('EXPERIMENT_ALREADY_INITIALIZED',409);
  for(const d of ['gateway','signer','authority','owner','public','sign','fresh'])mkdirSync(join(root,d),{recursive:true,mode:0o700});
  const socket=(label:string,dir:string)=>process.platform==='win32'?`\\\\.\\pipe\\atara-${randomUUID()}`:join(root,dir,label+'.sock');
  const c:Config={walletId:randomUUID(),signerWalletId:randomUUID(),gatewaySocket:fixedSockets?'/run/public/gateway.sock':socket('gateway','public'),signerSocket:fixedSockets?'/run/sign/signer.sock':socket('signer','sign'),gatewayFreshSocket:fixedSockets?'/run/fresh/gateway.sock':socket('gateway','fresh'),signerFreshSocket:fixedSockets?'/run/fresh/signer.sock':socket('signer','fresh')};
  for(const domain of ['gateway','signer','authority'])put(root,domain,'config.json',JSON.stringify(c));
  const gatewayKey=randomBytes(32).toString('hex'),freshGatewayKey=randomBytes(32).toString('hex'),freshSignerKey=randomBytes(32).toString('hex');
  for(const domain of ['gateway','signer'])put(root,domain,'gateway.key',gatewayKey);
  for(const domain of ['gateway','signer','authority'])put(root,domain,'fresh-gateway.key',freshGatewayKey);
  for(const domain of ['signer','authority'])put(root,domain,'fresh-signer.key',freshSignerKey);
  const owner=generateKeyPairSync('ed25519'),proof=generateKeyPairSync('ed25519');
  put(root,'owner','approval.pem',String(owner.privateKey.export({type:'pkcs8',format:'pem'})));
  put(root,'signer','owner.pub',String(owner.publicKey.export({type:'spki',format:'pem'})));
  put(root,'signer','proof.pem',String(proof.privateKey.export({type:'pkcs8',format:'pem'})));
  put(root,'gateway','proof.pub',String(proof.publicKey.export({type:'spki',format:'pem'})));
  const token=randomBytes(32).toString('base64url');put(root,'public','agent.token',token);
  chmodSync(join(root,'public','agent.token'),0o640);
  const now=Date.now(),policy=parsePolicy({id:'policy-offline',agentId:'agent-offline',network:'monero-stagenet',asset:'XMR',recipients:['mock:merchant'],startsAt:now-1_000,expiresAt:now+86_400_000,maxPerPaymentAtomic:'1000',maxTotalAtomic:'10000',maxDailyAtomic:'10000',humanApprovalAboveAtomic:'0'});
  const store=openCore(join(root,'gateway'));
  const ceiling = '10000', recipientId = 'recipient-offline', alias = 'mock:merchant';
  store.setWalletLimit(ceiling);store.setRecipientLimit(recipientId,ceiling);store.bindRecipientAlias(alias,recipientId);store.registerAgent(policy.agentId,token);store.setAgentLimit(policy.agentId,ceiling);store.installPolicy(policy);store.close();
  const adapter=new FakeMoneroWalletRpcAdapter({dbPath:join(root,'gateway','wallet.sqlite'),feeAtomic:'10',balanceAtomic:'1000000'});adapter.close();
  GuardedDomain.initialize(join(root,'gateway'),c.walletId,GATEWAY_SCHEMA);
  GuardedDomain.initialize(join(root,'signer'),c.signerWalletId,SIGNER_SCHEMA);
  const gatewayClient=new FreshnessClient({socketPath:c.gatewayFreshSocket,walletId:c.walletId,key:key(root,'gateway','fresh-gateway.key')});
  const signerClient=new FreshnessClient({socketPath:c.signerFreshSocket,walletId:c.signerWalletId,key:key(root,'signer','fresh-signer.key')});
  const gw=new GuardedDomain(join(root,'gateway'),gatewayFiles(join(root,'gateway')),gatewayClient);
  const si=new GuardedDomain(join(root,'signer'),[],signerClient);
  si.db.prepare('INSERT INTO ownerpolicies(id,document,revoked) VALUES (?,?,0)').run(policy.id,JSON.stringify(policy));
  installSignerLimits(si.db, {
    wallet: ceiling,
    agents: [{ id: policy.agentId, limit: ceiling }],
    recipients: [{ id: recipientId, aliases: [alias], limit: ceiling }],
  });
  enrollFreshness({databasePath:join(root,'authority','gateway.sqlite'),key:key(root,'authority','fresh-gateway.key'),initial:gw.snapshot()});
  enrollFreshness({databasePath:join(root,'authority','signer.sqlite'),key:key(root,'authority','fresh-signer.key'),initial:si.snapshot()});
  gw.close();si.close();
}
export function openGateway(root:string):OfflineGateway {
  const c=config(root,'gateway'),directory=join(root,'gateway');
  if(gatewayFiles(directory).some(p=>!existsSync(p))||!existsSync(join(directory,'state.sqlite')))fail('EXPERIMENT_STATE_MISSING',503);
  const store=openCore(directory);
  const adapter=new FakeMoneroWalletRpcAdapter({dbPath:join(directory,'wallet.sqlite'),feeAtomic:'10'});
  const domain=new GuardedDomain(directory,gatewayFiles(directory),new FreshnessClient({socketPath:c.gatewayFreshSocket,walletId:c.walletId,key:key(root,'gateway','fresh-gateway.key')}));
  return new OfflineGateway({domain,store,adapter,gatewayKey:key(root,'gateway','gateway.key'),proofPublicKey:read(root,'gateway','proof.pub'),sign:grant=>callLocal(c.signerSocket,'/sign',grant)});
}
export function openSigner(root:string):{signer:OfflineSigner;domain:GuardedDomain} {
  const c=config(root,'signer');
  const domain=new GuardedDomain(join(root,'signer'),[],new FreshnessClient({socketPath:c.signerFreshSocket,walletId:c.signerWalletId,key:key(root,'signer','fresh-signer.key')}));
  return {domain,signer:new OfflineSigner(domain,{gatewayKey:key(root,'signer','gateway.key'),ownerPublicKey:read(root,'signer','owner.pub'),proofPrivateKey:read(root,'signer','proof.pem'),gatewayFreshness:new FreshnessClient({socketPath:c.gatewayFreshSocket,walletId:c.walletId,key:key(root,'signer','fresh-gateway.key')})})};
}
export async function runAuthority(root:string):Promise<()=>Promise<void>> {
  const c=config(root,'authority');
  const a=await startFreshnessService({databasePath:join(root,'authority','gateway.sqlite'),socketPath:c.gatewayFreshSocket,key:key(root,'authority','fresh-gateway.key'),socketMode:0o660});
  const b=await startFreshnessService({databasePath:join(root,'authority','signer.sqlite'),socketPath:c.signerFreshSocket,key:key(root,'authority','fresh-signer.key'),socketMode:0o660});
  return async()=>{await a.close();await b.close();};
}
export async function runSigner(root:string):Promise<()=>Promise<void>> {
  const c=config(root,'signer'),{signer,domain}=openSigner(root);
  const server=await serveLocal(c.signerSocket,async(path,body)=>{if(path!=='/sign')fail('NO_ADMIN_INTERFACE',404);return signer.sign(body);});
  return async()=>{await new Promise<void>(r=>server.close(()=>r()));domain.close();};
}
export async function runGateway(root:string):Promise<()=>Promise<void>> {
  const c=config(root,'gateway'),gw=openGateway(root);
  const server=await serveLocal(c.gatewaySocket,async(path,body)=>{
    if(!body||typeof body!=='object'||Array.isArray(body))fail('INVALID_SCHEMA',400);
    const b=body as Record<string,unknown>;
    if(typeof b.token!=='string')fail('UNAUTHENTICATED',401);
    if(path==='/prepare'&&Object.keys(b).sort().join(',')==='payment,token')return gw.prepare(b.token,b.payment);
    if(path==='/execute'&&Object.keys(b).sort().join(',')==='requestId,token'&&typeof b.requestId==='string')return gw.execute(b.token,b.requestId);
    if(path==='/status'&&Object.keys(b).sort().join(',')==='requestId,token'&&typeof b.requestId==='string')return gw.status(b.token,b.requestId);
    fail('NO_ADMIN_INTERFACE',404);
  });
  return async()=>{await new Promise<void>(r=>server.close(()=>r()));gw.close();};
}
export function ownerKey(root:string):string{return read(root,'owner','approval.pem');}
