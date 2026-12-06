// Disposable simulation benchmark, no keys/network/wallet. FULL SQLite sync
// and test-witness I/O are included. Results are not production sizing claims.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { fixture, payment } from '../tests/support/fixtures.ts';
const count=Number(process.argv[2]??5000);
assert.ok(Number.isSafeInteger(count) && count>=1000 && count<=10000);
const f=fixture({maxTotalAtomic:'1000000000',maxDailyAtomic:'1000000000'});
const samples:number[]=[];const started=performance.now();
console.log(JSON.stringify({benchmark:'simulation-ledger',count,node:process.version,sqlite:process.versions.sqlite,witness:'RESTORABLE TEST MODEL ONLY',accounting:'incremental counters, full fingerprints retained',synchronous:'FULL'}));
try {
  for(let i=0;i<count;i++) {
    const t=performance.now();await f.service.pay(f.token,payment({amountAtomic:'1',maxFeeAtomic:'1'}));samples.push(performance.now()-t);
    if((i+1)%1000===0) console.log(JSON.stringify({completed:i+1,elapsedMs:Math.round(performance.now()-started),last1000MeanMs:samples.slice(-1000).reduce((a,b)=>a+b,0)/1000}));
  }
  const exposure=f.store.walletExposure();assert.equal(exposure.reservedAndSpent,BigInt(count)*2n);assert.equal(f.store.verifyAccounting().consistent,true);
  const sorted=[...samples].sort((a,b)=>a-b);const elapsedMs=performance.now()-started;
  console.log(JSON.stringify({result:'PASS',completed:count,totalCostAtomic:exposure.reservedAndSpent.toString(),elapsedMs:Math.round(elapsedMs),paymentsPerSecond:count/(elapsedMs/1000),p50Ms:sorted[Math.floor(count*.50)],p95Ms:sorted[Math.floor(count*.95)],p99Ms:sorted[Math.floor(count*.99)],maxRssMiB:Math.round(process.resourceUsage().maxRSS/1024)}));
} finally {f.cleanup();}
