import '../../scripts/runtime-guard.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setupLab,runAuthority,runGateway,runSigner,openGateway,ownerKey,openSigner } from './lab.ts';
const [command,rootValue,...args]=process.argv.slice(2);
if(!rootValue)throw new Error('Usage: cli.ts setup|authority|gateway|signer|review|confirm|exposure|revoke-signer <lab>');
const root=resolve(rootValue);
if(command==='setup')setupLab(root,args[0]==='docker');
else if(command==='authority'||command==='gateway'||command==='signer') {
  const close=await ({authority:runAuthority,gateway:runGateway,signer:runSigner}[command])(root);
  console.log(JSON.stringify({event:'offline_service_ready',role:command,mode:'offline-fake'}));
  const stop=()=>{void close().then(()=>process.exit(0));};process.on('SIGTERM',stop);process.on('SIGINT',stop);
} else if(command==='review') {
  const [id,digest,decision]=args;if(!id||!digest||!['accept','deny'].includes(decision??''))throw Error('review <lab> <id> <exact-intent-digest> accept|deny');
  const gw=openGateway(root);try{await gw.review(id,digest,ownerKey(root),decision==='accept');console.log('OFFLINE_OWNER_'+decision!.toUpperCase());}finally{gw.close();}
} else if(command==='confirm') {
  if(!args[0])throw Error('request ID required');const gw=openGateway(root);try{console.log(JSON.stringify(await gw.confirmFictitiously(args[0])));}finally{gw.close();}
} else if(command==='balance') {
  const gw=openGateway(root);try{console.log(JSON.stringify(gw.adapter.getBalance()));}finally{gw.close();}
} else if(command==='exposure') {
  const gw=openGateway(root);try{console.log(JSON.stringify(gw.store.walletExposure(),(_,v)=>typeof v==='bigint'?v.toString():v));}finally{gw.close();}
} else if(command==='revoke-signer') {
  const {domain}=openSigner(root);try{await domain.run(()=>domain.db.prepare('UPDATE ownerpolicies SET revoked=1 WHERE id=?').run(args[0]??'policy-offline'));console.log('SIGNER_POLICY_REVOKED');}finally{domain.close();}
} else throw Error('UNKNOWN_OFFLINE_COMMAND');
