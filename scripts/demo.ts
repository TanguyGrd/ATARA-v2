import { simulationStore, provisionSimulationLimits } from '../tests/support/simulation-witness.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { request } from 'node:http';
import { PaymentStore } from '../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../packages/private-wallet/src/adapter.ts';
import { paymentDigest } from '../packages/privacy-infrastructure/src/index.ts';
import { parsePayment } from '../packages/protocol/src/index.ts';
import { startGateway } from '../apps/local-gateway/src/server.ts';

// Disposable simulated fixtures. Tokens exist only in memory and never print.
const scratch = resolve('work');
mkdirSync(scratch,{ recursive: true });
const dir = mkdtempSync(join(scratch,'demo-'));
const store = simulationStore(join(dir,'state'));
provisionSimulationLimits(store,['mock:merchant-demo']);
const token = randomBytes(32).toString('base64url');
const now = Date.now();
store.registerAgent('agent-demo',token);
store.setAgentLimit('agent-demo','2200');
store.installPolicy({ id: 'policy-demo', agentId: 'agent-demo', network: 'monero-stagenet', asset: 'XMR', recipients: ['mock:merchant-demo'], startsAt: now, expiresAt: now+3600_000, maxPerPaymentAtomic: '1100', maxTotalAtomic: '2200', maxDailyAtomic: '2200', humanApprovalAboveAtomic: '0' });
const p = parsePayment({ version: 1, requestId: randomUUID(), paymentId: 'invoice-demo-001', policyId: 'policy-demo', agentId: 'agent-demo', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR', recipient: 'mock:merchant-demo', amountAtomic: '1000', maxFeeAtomic: '100', createdAt: now, expiresAt: now+120_000 });
const { server, socketPath } = await startGateway(new PaymentService(store,new MockPaymentAdapter()),join(dir,'ipc'));
const send = () => new Promise<unknown>((resolve,reject) => {
  const req = request({ socketPath, path: '/v1/payments', method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } },res => {
    let data = '';
    res.on('data',chunk => { data += chunk; });
    res.on('end',() => resolve({ status: res.statusCode, body: JSON.parse(data) }));
  });
  req.on('error',reject);
  req.end(JSON.stringify(p));
});
try {
  console.log('1. Sans confirmation humaine:',await send());
  // Demo-only owner action. An actual agent has no approval endpoint.
  store.approve(p,paymentDigest(p),Date.now());
  console.log('2. Après confirmation exacte par le propriétaire:',await send());
  console.log('3. Rejeu refusé:',await send());
} finally {
  await new Promise<void>((resolve,reject) => server.close(error => error ? reject(error) : resolve()));
  store.close();
  rmSync(dir,{ recursive: true, force: true });
}
