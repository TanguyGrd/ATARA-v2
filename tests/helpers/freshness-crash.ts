import { startFreshnessService } from '../../experiments/offline-monero/freshness/index.ts';
const [databasePath,socketPath,keyHex]=process.argv.slice(2);
if(!databasePath || !socketPath || !keyHex)throw new Error('missing test parameters');
await startFreshnessService({databasePath,socketPath,key:Buffer.from(keyHex,'hex'),afterCommit:()=>process.exit(73)});
process.stdout.write('READY\n');
