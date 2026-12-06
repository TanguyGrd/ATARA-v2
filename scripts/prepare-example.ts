import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const now = Date.now();
mkdirSync('work',{ recursive: true, mode: 0o700 });
const policy = { id: 'policy-example', agentId: 'agent-example', network: 'monero-stagenet', asset: 'XMR', recipients: ['mock:merchant'], startsAt: now, expiresAt: now+3600_000, maxPerPaymentAtomic: '1100', maxTotalAtomic: '2200', maxDailyAtomic: '2200', humanApprovalAboveAtomic: '0' };
const payment = { version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: policy.id, agentId: policy.agentId, nonce: randomUUID(), network: policy.network, asset: policy.asset, recipient: policy.recipients[0], amountAtomic: '1000', maxFeeAtomic: '100', createdAt: now, expiresAt: now+120_000 };
writeFileSync('work/example-policy.json',JSON.stringify(policy,null,2)+'\n',{ mode: 0o600, flag: 'wx' });
writeFileSync('work/example-request.json',JSON.stringify(payment,null,2)+'\n',{ mode: 0o600, flag: 'wx' });
console.log('Exemples simulés créés dans work/. Demande valable 120 secondes. Les fichiers existants ne sont jamais écrasés.');
