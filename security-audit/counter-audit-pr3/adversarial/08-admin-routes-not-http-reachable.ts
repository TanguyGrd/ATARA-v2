// ADVERSARIAL POC — NOT part of the official test suite.
//
// PR #3 adds two new owner-only capabilities (`set-agent-limit`, `exposure`)
// to admin-command.ts. docs/LOCAL_API.md states they are "jamais exposé[s]
// via HTTP" / CLI-only. gateway.test.ts already proves a fixed list of
// guessed paths 404s, but it was written before these two commands existed
// and doesn't name them. This script confirms, against the real HTTP
// transport, that a compromised/malicious agent holding only a valid
// Bearer token cannot reach either new capability by guessing plausible
// route names, and cannot use them to inflate its own cap or read another
// agent's exposure.
import { request } from 'node:http';
import type { OutgoingHttpHeaders } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../../packages/private-wallet/src/adapter.ts';
import { startGateway } from '../../../apps/local-gateway/src/server.ts';

function send(socketPath: string, token: string, path: string, method: string, body?: unknown): Promise<{ status: number; body: string }> {
  return new Promise((resolvePromise, reject) => {
    const headers: OutgoingHttpHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const req = request({ socketPath, method, path, headers }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolvePromise({ status: res.statusCode!, body: data }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const now = Date.now();
mkdirSync(resolve('work'), { recursive: true });
const dir = mkdtempSync(join(resolve('work'), 'poc-admin-not-http-'));
const token = randomBytes(32).toString('base64url');
const store = new PaymentStore(join(dir, 'state'));
store.registerAgent('agent-probe', token);
store.setAgentLimit('agent-probe', '1000');
store.installPolicy({
  id: 'policy-probe', agentId: 'agent-probe', network: 'monero-stagenet', asset: 'XMR',
  recipients: ['mock:merchant'], startsAt: now - 1000, expiresAt: now + 3_600_000,
  maxPerPaymentAtomic: '1000', maxTotalAtomic: '1000', maxDailyAtomic: '1000', humanApprovalAboveAtomic: '1000',
});
const { server, socketPath } = await startGateway(new PaymentService(store, new MockPaymentAdapter()), join(dir, 'ipc'));

const guesses: Array<{ path: string; method: string; body?: unknown }> = [
  { path: '/v1/agents/agent-probe/limit', method: 'POST', body: { maxTotalAtomic: '99999999999' } },
  { path: '/v1/set-agent-limit', method: 'POST', body: { agentId: 'agent-probe', maxTotalAtomic: '99999999999' } },
  { path: '/v1/exposure/agent-probe', method: 'GET' },
  { path: '/v1/exposure', method: 'GET' },
  { path: '/v1/admin/exposure', method: 'GET' },
  { path: '/v1/payments/agent-probe/exposure', method: 'GET' },
];

let anyLeaked = false;
for (const g of guesses) {
  const result = await send(socketPath, token, g.path, g.method, g.body);
  const leaked = result.status !== 404;
  if (leaked) anyLeaked = true;
  console.log(`${g.method} ${g.path} -> ${result.status}${leaked ? '  *** UNEXPECTED: not a 404 ***' : ' (correctly not found)'}`);
}

console.log(anyLeaked
  ? '\n*** FAIL: at least one owner-only capability is reachable over the agent HTTP transport. ***'
  : '\nPASS: set-agent-limit and exposure remain CLI-only; no route guess reached them over the socket.');

await new Promise<void>(resolvePromise => server.close(() => resolvePromise()));
store.close();
rmSync(dir, { recursive: true, force: true });
