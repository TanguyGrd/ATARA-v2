// Local IPC only. No TCP hostname, daemon URL or Monero RPC transport exists.
import { createServer, request } from 'node:http';
import type { Server } from 'node:http';
import { chmodSync } from 'node:fs';
import { PaymentError } from '../../packages/protocol/src/index.ts';
export function callLocal(socketPath:string,path:string,body:unknown):Promise<unknown> {
  return new Promise((resolve,reject)=>{
    const req=request({socketPath,path,method:'POST',headers:{'content-type':'application/json'},timeout:5_000},res=>{
      let text='';res.on('data',(chunk:Buffer)=>{text+=chunk.toString();if(text.length>64_000)req.destroy(new Error('IPC_RESPONSE_TOO_LARGE'));});
      res.on('end',()=>{try {const value=JSON.parse(text);if(res.statusCode!==200)reject(new PaymentError(String(value.error??'IPC_FAILURE'),res.statusCode));else resolve(value);}catch(error){reject(error);}});
      res.on('error',reject);
    });req.on('timeout',()=>req.destroy(new Error('IPC_UNAVAILABLE')));req.on('error',reject);req.end(JSON.stringify(body));
  });
}
export async function serveLocal(socketPath:string,handler:(path:string,body:unknown)=>Promise<unknown>):Promise<Server> {
  const server=createServer((req,res)=>{
    if(req.method!=='POST'){res.writeHead(405);res.end();return;}
    let text='';req.setTimeout(5_000,()=>req.destroy());
    req.on('data',(chunk:Buffer)=>{text+=chunk.toString();if(text.length>64_000)req.destroy();});
    req.on('end',()=>{void(async()=>{
      try {const result=await handler(req.url??'',JSON.parse(text));res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(result));}
      catch(error){const p=error instanceof PaymentError?error:new PaymentError('OFFLINE_OPERATION_BLOCKED',503);res.writeHead(p.status,{'content-type':'application/json'});res.end(JSON.stringify({error:p.code}));}
    })();});
  });
  server.maxConnections=32;server.requestTimeout=5_000;
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(socketPath,resolve);});
  if(process.platform!=='win32')chmodSync(socketPath,0o660);
  return server;
}
