import { simulationStore, provisionSimulationLimits } from './simulation-witness.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PaymentStore } from '../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../packages/private-wallet/src/adapter.ts';
import type { PaymentRequest, Policy } from '../../packages/protocol/src/index.ts';
import { PaymentError } from '../../packages/protocol/src/index.ts';

export const NOW = Date.UTC(2026,10,8,12);
export function policy(overrides: Partial<Policy> = {}): Policy {
  return { id: 'policy-test', agentId: 'agent-test', network: 'monero-stagenet', asset: 'XMR', recipients: ['mock:merchant'], startsAt: NOW-1000, expiresAt: NOW+86_400_000, maxPerPaymentAtomic: '1000', maxTotalAtomic: '3000', maxDailyAtomic: '2000', humanApprovalAboveAtomic: '1000', ...overrides };
}
export function payment(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return { version: 1, requestId: randomUUID(), paymentId: randomUUID(), policyId: 'policy-test', agentId: 'agent-test', nonce: randomUUID(), network: 'monero-stagenet', asset: 'XMR', recipient: 'mock:merchant', amountAtomic: '600', maxFeeAtomic: '100', createdAt: NOW, expiresAt: NOW+120_000, ...overrides };
}
export function temp(): string {
  const root = resolve('work');
  mkdirSync(root,{ recursive: true });
  return mkdtempSync(join(root,'test-'));
}
export function fixture(overrides: Partial<Policy> = {}) {
  const dir = temp();
  const token = randomBytes(32).toString('base64url');
  const store = simulationStore(join(dir,'state'));
  provisionSimulationLimits(store);
  store.registerAgent('agent-test',token);
  store.setAgentLimit('agent-test','18446744073709551615');
  store.installPolicy(policy(overrides));
  const adapter = new MockPaymentAdapter();
  const clock = { now: NOW };
  const service = new PaymentService(store,adapter,() => clock.now);
  return { dir, token, store, adapter, service, clock, cleanup() { store.close(); rmSync(dir,{ recursive: true, force: true }); } };
}
export const code = (expected: string) => (error: unknown): boolean => error instanceof PaymentError && error.code === expected;
