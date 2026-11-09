import { simulationStore } from './support/simulation-witness.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { PaymentStore } from '../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../packages/private-wallet/src/adapter.ts';
import type { PaymentAdapter } from '../packages/private-wallet/src/adapter.ts';
import { paymentDigest } from '../packages/privacy-infrastructure/src/index.ts';
import { fixture, payment, policy, NOW, code } from './support/fixtures.ts';

test('allowed payment is simulated and can be read only by its agent',async t => {
  const f = fixture(); t.after(() => f.cleanup());
  const p = payment();
  assert.equal((await f.service.pay(f.token,p)).reference,`mock:${p.requestId}`);
  assert.equal(f.adapter.calls,1);
  assert.equal(f.service.status(f.token,p.requestId).status,'completed');
  const other = randomBytes(32).toString('base64url');
  f.store.registerAgent('agent-other',other);
  assert.throws(() => f.service.status(other,p.requestId),code('PAYMENT_NOT_FOUND'));
  assert.equal(readFileSync(join(f.dir,'state/payments.sqlite')).includes(f.token),false);
});

const rejects: { name: string; expected: string; configure?: (f: ReturnType<typeof fixture>) => void; request?: Parameters<typeof payment>[0] }[] = [
  { name: 'unknown policy', expected: 'POLICY_NOT_FOUND', request: { policyId: 'unknown-policy' } },
  { name: 'credential bound to a different agent', expected: 'AGENT_BINDING_MISMATCH', request: { agentId: 'agent-other' } },
  { name: 'unlisted recipient', expected: 'RECIPIENT_DENIED', request: { recipient: 'mock:untrusted' } },
  { name: 'fee makes payment exceed limit', expected: 'PER_PAYMENT_LIMIT', request: { amountAtomic: '1000', maxFeeAtomic: '1' } },
  { name: 'expired request at exact boundary', expected: 'REQUEST_INACTIVE', configure: f => { f.clock.now = NOW+120_000; } },
  { name: 'future request', expected: 'REQUEST_INACTIVE', request: { createdAt: NOW+1, expiresAt: NOW+120_001 } },
  { name: 'expired policy', expected: 'POLICY_INACTIVE', configure: f => { f.clock.now = NOW+86_400_000; } },
  { name: 'revoked policy', expected: 'POLICY_REVOKED', configure: f => f.store.revokePolicy('policy-test') },
  { name: 'revoked agent token', expected: 'UNAUTHENTICATED', configure: f => f.store.revokeAgent('agent-test') },
];
for (const c of rejects) test(`rejects ${c.name} without adapter invocation`,async t => {
  const f = fixture(); t.after(() => f.cleanup()); c.configure?.(f);
  await assert.rejects(f.service.pay(f.token,payment(c.request)),code(c.expected));
  assert.equal(f.adapter.calls,0);
});
test('wrong credentials fail closed',async t => {
  const f = fixture(); t.after(() => f.cleanup());
  for (const token of ['', 'short', randomBytes(32).toString('base64url')]) await assert.rejects(f.service.pay(token,payment()),code('UNAUTHENTICATED'));
  assert.equal(f.adapter.calls,0);
});
test('policy cannot be used before its start or by another agent',async t => {
  const f = fixture({ startsAt: NOW+1 }); t.after(() => f.cleanup());
  await assert.rejects(f.service.pay(f.token,payment()),code('POLICY_INACTIVE'));
  const token = randomBytes(32).toString('base64url');
  f.store.registerAgent('agent-other',token);
  await assert.rejects(f.service.pay(token,payment({ agentId: 'agent-other' })),code('POLICY_BINDING_MISMATCH'));
});
test('exact limit succeeds and budget persists after restart',async t => {
  const f = fixture({ maxTotalAtomic: '1000', maxDailyAtomic: '1000' });
  try {
    await f.service.pay(f.token,payment({ amountAtomic: '900' }));
    f.store.close();
    const reopened = simulationStore(join(f.dir,'state'));
    try {
      const adapter = new MockPaymentAdapter();
      await assert.rejects(new PaymentService(reopened,adapter,() => NOW).pay(f.token,payment({ amountAtomic: '1', maxFeeAtomic: '0' })),code('TOTAL_LIMIT'));
      assert.equal(adapter.calls,0);
    } finally { reopened.close(); }
  } finally { rmSync(f.dir,{ recursive: true, force: true }); }
});
test('daily quota counts fees and rolls on server UTC day; lifetime remains',async t => {
  const f = fixture({ expiresAt: NOW+3*86_400_000, maxTotalAtomic: '3000', maxDailyAtomic: '1000' }); t.after(() => f.cleanup());
  await f.service.pay(f.token,payment());
  await assert.rejects(f.service.pay(f.token,payment({ amountAtomic: '300', maxFeeAtomic: '1' })),code('DAILY_LIMIT'));
  f.clock.now = NOW+86_400_000;
  await f.service.pay(f.token,payment({ createdAt: f.clock.now, expiresAt: f.clock.now+120_000 }));
  f.clock.now = NOW+2*86_400_000;
  await f.service.pay(f.token,payment({ amountAtomic: '1000', maxFeeAtomic: '0', createdAt: f.clock.now, expiresAt: f.clock.now+120_000 }));
  await assert.rejects(f.service.pay(f.token,payment({ amountAtomic: '601', maxFeeAtomic: '0', createdAt: f.clock.now, expiresAt: f.clock.now+120_000 })),code('TOTAL_LIMIT'));
  assert.equal(f.adapter.calls,3);
});
for (const identity of ['requestId','paymentId','nonce'] as const) test(`duplicate ${identity} cannot trigger another payment`,async t => {
  const f = fixture(); t.after(() => f.cleanup());
  const p = payment();
  await f.service.pay(f.token,p);
  await assert.rejects(f.service.pay(f.token,payment({ [identity]: p[identity] })),code('DUPLICATE_PAYMENT'));
  assert.equal(f.adapter.calls,1);
});
test('simultaneous retries reserve once',async t => {
  const f = fixture(); t.after(() => f.cleanup());
  const p = payment();
  const results = await Promise.allSettled(Array.from({ length: 12 },() => f.service.pay(f.token,p)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length,1);
  assert.equal(f.adapter.calls,1);
});
test('owner approval is exact, single-use, expires with request and cannot bypass limits',async t => {
  const f = fixture({ humanApprovalAboveAtomic: '0' }); t.after(() => f.cleanup());
  const p = payment();
  await assert.rejects(f.service.pay(f.token,p),code('HUMAN_APPROVAL_REQUIRED'));
  assert.throws(() => f.store.approve(p,'0'.repeat(64),NOW),code('APPROVAL_DIGEST_MISMATCH'));
  f.store.approve(p,paymentDigest(p),NOW);
  await assert.rejects(f.service.pay(f.token,{ ...p, recipient: 'mock:other' }),code('RECIPIENT_DENIED'));
  await assert.rejects(f.service.pay(f.token,{ ...p, amountAtomic: '601' }),code('HUMAN_APPROVAL_REQUIRED'));
  await f.service.pay(f.token,p);
  await assert.rejects(f.service.pay(f.token,p),code('DUPLICATE_PAYMENT'));
  const tooMuch = payment({ amountAtomic: '1001', maxFeeAtomic: '0' });
  assert.throws(() => f.store.approve(tooMuch,paymentDigest(tooMuch),NOW),code('PER_PAYMENT_LIMIT'));
  const expired = payment(); f.store.approve(expired,paymentDigest(expired),NOW);
  f.clock.now = expired.expiresAt;
  await assert.rejects(f.service.pay(f.token,expired),code('REQUEST_INACTIVE'));
});
test('revocation invalidates an unused human approval',async t => {
  const f = fixture({ humanApprovalAboveAtomic: '0' }); t.after(() => f.cleanup());
  const p = payment(); f.store.approve(p,paymentDigest(p),NOW);
  f.store.revokePolicy('policy-test');
  await assert.rejects(f.service.pay(f.token,p),code('POLICY_REVOKED'));
});
test('failed/ambiguous adapter retains budget and cannot be retried',async t => {
  const f = fixture({ maxTotalAtomic: '1000', maxDailyAtomic: '1000' }); t.after(() => f.cleanup());
  let calls = 0;
  const adapter: PaymentAdapter = { kind: 'mock', network: 'monero-stagenet', async pay() { calls++; throw new Error('secret error text must not escape'); } };
  const service = new PaymentService(f.store,adapter,() => NOW);
  const p = payment();
  await assert.rejects(service.pay(f.token,p),code('PAYMENT_OUTCOME_UNKNOWN'));
  assert.equal(service.status(f.token,p.requestId).status,'unknown');
  await assert.rejects(service.pay(f.token,p),code('DUPLICATE_PAYMENT'));
  await assert.rejects(service.pay(f.token,payment({ amountAtomic: '301', maxFeeAtomic: '0' })),code('TOTAL_LIMIT'));
  assert.equal(calls,1);
});
test('mutating caller input while adapter waits cannot change reserved intent',async t => {
  const f = fixture(); t.after(() => f.cleanup());
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const adapter: PaymentAdapter = { kind: 'mock', network: 'monero-stagenet', async pay(p) { await gate; assert.equal(p.amountAtomic,'600'); assert.ok(Object.isFrozen(p)); return { reference: `mock:${p.requestId}` }; } };
  const p = payment(); const pending = new PaymentService(f.store,adapter,() => NOW).pay(f.token,p);
  p.amountAtomic = '999999'; release(); await pending;
});
test('observed clock rollback cannot reactivate expired permissions',async t => {
  const f = fixture({ expiresAt: NOW+1 }); t.after(() => f.cleanup());
  f.clock.now = NOW+1;
  await assert.rejects(f.service.pay(f.token,payment()),code('POLICY_INACTIVE'));
  f.clock.now = NOW;
  await assert.rejects(f.service.pay(f.token,payment()),code('CLOCK_REGRESSION'));
});
test('installing an existing policy cannot reset or change its budget',async t => {
  const f = fixture(); t.after(() => f.cleanup());
  await f.service.pay(f.token,payment());
  assert.throws(() => f.store.installPolicy(policy({ maxTotalAtomic: '99999' })));
});
test('unrecognized adapter configuration is rejected before use',t => {
  const f = fixture(); t.after(() => f.cleanup());
  assert.throws(() => new PaymentService(f.store,{ kind: 'real', network: 'monero-mainnet' } as unknown as PaymentAdapter),code('REAL_ADAPTER_DISABLED'));
});
