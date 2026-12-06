import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ATOMIC, atomic, parsePayment, parsePolicy } from '../packages/protocol/src/index.ts';
import { authorize } from '../packages/agent-payment-security/src/engine.ts';
import { paymentDigest } from '../packages/privacy-infrastructure/src/index.ts';
import { code, NOW, payment, policy } from './support/fixtures.ts';

for (const value of ['0','-1','1.5','1e3','01',' 1','+1','18446744073709551616',42,NaN,Infinity,null]) {
  test(`strict atomic amount rejects ${String(value)}`,() => assert.throws(() => atomic(value),code('INVALID_AMOUNT')));
}
test('integer arithmetic preserves uint64 precision',() => {
  assert.equal(atomic(MAX_ATOMIC.toString()),MAX_ATOMIC);
  assert.equal(atomic('0',true),0n);
});
test('wire schema denies privilege flags, nested data and real addresses',() => {
  assert.throws(() => parsePayment({ ...payment(), humanApproved: true }),code('INVALID_SCHEMA'));
  assert.throws(() => parsePayment({ ...payment(), seed: 'never allowed' }),code('INVALID_SCHEMA'));
  assert.throws(() => parsePayment(payment({ recipient: 'real-wallet-address' })),code('INVALID_SCHEMA'));
  assert.throws(() => parsePayment(null),code('INVALID_SCHEMA'));
  assert.throws(() => parsePayment([]),code('INVALID_SCHEMA'));
  assert.throws(() => parsePayment({ ...payment(), amountAtomic: { toString: () => '1' } }),code('INVALID_AMOUNT'));
});
test('stagenet and XMR are the only accepted protocol values',() => {
  assert.throws(() => parsePayment({ ...payment(), network: 'monero-mainnet' }),code('UNSUPPORTED_NETWORK_OR_ASSET'));
  assert.throws(() => parsePayment({ ...payment(), asset: 'USDC' }),code('UNSUPPORTED_NETWORK_OR_ASSET'));
});
test('time windows, fee overflow and policy consistency are strict',() => {
  assert.throws(() => parsePayment(payment({ expiresAt: NOW+120_001 })),code('INVALID_REQUEST_WINDOW'));
  assert.throws(() => parsePayment(payment({ expiresAt: NOW })),code('INVALID_REQUEST_WINDOW'));
  assert.throws(() => parsePayment(payment({ amountAtomic: MAX_ATOMIC.toString(), maxFeeAtomic: '1' })),code('INVALID_AMOUNT'));
  assert.throws(() => parsePolicy(policy({ maxTotalAtomic: '100' })),code('INVALID_POLICY'));
  assert.throws(() => parsePolicy(policy({ recipients: ['mock:a','mock:a'] })),code('INVALID_POLICY'));
  assert.throws(() => parsePolicy({ ...policy(), bypass: true }),code('INVALID_SCHEMA'));
});
test('approval digest binds every request field and ignores JSON property order',() => {
  const p = payment();
  const digest = paymentDigest(p);
  const fields: Partial<typeof p>[] = [{ requestId: 'another-request' },{ paymentId: 'another-payment' },{ policyId: 'another-policy' },{ agentId: 'another-agent' },{ nonce: 'another-long-nonce' },{ recipient: 'mock:other' },{ amountAtomic: '601' },{ maxFeeAtomic: '101' },{ createdAt: NOW+1 },{ expiresAt: NOW+119_999 }];
  for (const change of fields) assert.notEqual(paymentDigest({ ...p, ...change }),digest);
  assert.equal(paymentDigest(Object.fromEntries(Object.entries(p).reverse()) as typeof p),digest);
});
test('engine is deterministic and human threshold includes reserved fee',() => {
  const p = parsePayment(payment());
  const pol = parsePolicy(policy({ humanApprovalAboveAtomic: '699' }));
  const ctx = { now: NOW, revoked: false, spentTotal: 0n, spentDay: 0n, approved: false };
  for (let i = 0; i < 20; i++) assert.throws(() => authorize(p,pol,ctx),code('HUMAN_APPROVAL_REQUIRED'));
  assert.doesNotThrow(() => authorize(p,pol,{ ...ctx, approved: true }));
});
test('standalone engine rejects invalid trusted context instead of allowing NaN comparisons',() => {
  const ctx = { now: NOW, revoked: false, spentTotal: 0n, spentDay: 0n, approved: false };
  assert.throws(() => authorize(payment(),policy(),{ ...ctx, now: NaN }),code('INVALID_AUTHORIZATION_CONTEXT'));
  assert.throws(() => authorize(payment(),policy(),{ ...ctx, spentTotal: -1n }),code('INVALID_AUTHORIZATION_CONTEXT'));
  assert.throws(() => authorize(payment(),policy(),{ ...ctx, spentDay: 1n }),code('INVALID_AUTHORIZATION_CONTEXT'));
});
