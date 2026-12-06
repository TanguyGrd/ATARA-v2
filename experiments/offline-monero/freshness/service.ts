// Explicit experimental entry point, not shipped in the production gateway.
import { readFileSync } from 'node:fs';
import { startFreshnessService } from './index.ts';
const [databasePath,socketPath,keyPath]=process.argv.slice(2);
if(!databasePath || !socketPath || !keyPath || process.argv.length!==5)throw new Error('usage: service.ts <enrolled-db> <socket-or-pipe> <fake-auth-key-file>');
const service=await startFreshnessService({databasePath,socketPath,key:readFileSync(keyPath)});
process.stdout.write('EXPERIMENTAL_FRESHNESS_READY\n');
for(const signal of ['SIGTERM','SIGINT'] as const)process.once(signal,()=>{void service.close().then(()=>process.exit(0));});
