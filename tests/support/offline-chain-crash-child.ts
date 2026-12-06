// Deliberate process-crash injection for the disposable offline chain only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openGateway, ownerKey } from '../../experiments/offline-monero/lab.ts';

const root = process.argv[2]!;
const gw = openGateway(root), token = readFileSync(join(root, 'public', 'agent.token'), 'utf8'), now = Date.now();
const prepared = await gw.prepare(token, { version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: 'policy-offline', agentId: 'agent-offline', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR', recipient: 'mock:merchant', amountAtomic: '600', maxFeeAtomic: '100', createdAt: now, expiresAt: now + 120_000 });
await gw.review(prepared.request.requestId, prepared.intentDigest, ownerKey(root), true);
await new Promise<void>((resolve, reject) => process.send!({ requestId: prepared.request.requestId }, undefined, {}, (error: Error | null) => error ? reject(error) : resolve()));
const reserve = gw.store.reserve.bind(gw.store);
gw.store.reserve = (token, value, now) => { reserve(token, value, now); process.exit(77); };
await gw.execute(token, prepared.request.requestId);
process.exit(2);
