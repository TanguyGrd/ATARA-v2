import { chownSync, chmodSync, readdirSync, lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setupLab } from './lab.ts';
for(const d of ['gateway','signer','authority','owner','public','sign','fresh']){mkdirSync('/lab/'+d,{recursive:true});chmodSync('/lab/'+d,0o700);}
setupLab('/lab',true);
function own(path:string,uid:number,gid:number):void {
  chownSync(path,uid,gid);
  if(lstatSync(path).isDirectory())for(const entry of readdirSync(path))own(join(path,entry),uid,gid);
}
for(const [directory,uid,gid] of [['gateway',10001,10003],['owner',10001,10003],['signer',10004,10006],['authority',10005,10007],['public',10001,10003],['sign',10004,10006],['fresh',10005,10007]] as const){
  own('/lab/'+directory,uid,gid);
  chmodSync('/lab/'+directory,['public','sign','fresh'].includes(directory)?0o750:0o700);
}
console.log('Initialized disposable offline-only lab; no production capability enrolled');
