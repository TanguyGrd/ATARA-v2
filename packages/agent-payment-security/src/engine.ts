import { fail, atomic, parsePayment, parsePolicy, time } from '../../protocol/src/index.ts';
import type { PaymentRequest, Policy } from '../../protocol/src/index.ts';

export type AuthorizationContext = {
  now: number;
  revoked: boolean;
  spentTotal: bigint;
  spentDay: bigint;
  approved: boolean;
};

// Pure deterministic checks. Inputs have passed the strict protocol parsers.
// Only trusted local state supplies context, never fields from the agent.
export function authorize(request: PaymentRequest, grant: Policy, ctx: AuthorizationContext): void {
  const p = parsePayment(request), policy = parsePolicy(grant);
  if (!time(ctx.now) || typeof ctx.revoked !== 'boolean' || typeof ctx.approved !== 'boolean' ||
      typeof ctx.spentTotal !== 'bigint' || typeof ctx.spentDay !== 'bigint' ||
      ctx.spentTotal < 0n || ctx.spentDay < 0n || ctx.spentDay > ctx.spentTotal) fail('INVALID_AUTHORIZATION_CONTEXT', 503);
  if (p.agentId !== policy.agentId || p.policyId !== policy.id) fail('POLICY_BINDING_MISMATCH');
  if (ctx.revoked) fail('POLICY_REVOKED');
  if (ctx.now < policy.startsAt || ctx.now >= policy.expiresAt) fail('POLICY_INACTIVE');
  if (p.network !== policy.network || p.asset !== policy.asset) fail('POLICY_BINDING_MISMATCH');
  if (p.createdAt > ctx.now || p.expiresAt <= ctx.now) fail('REQUEST_INACTIVE');
  if (!policy.recipients.includes(p.recipient)) fail('RECIPIENT_DENIED');
  const cost = atomic(p.amountAtomic) + atomic(p.maxFeeAtomic, true);
  if (cost > atomic(policy.maxPerPaymentAtomic)) fail('PER_PAYMENT_LIMIT');
  if (ctx.spentTotal + cost > atomic(policy.maxTotalAtomic)) fail('TOTAL_LIMIT');
  if (ctx.spentDay + cost > atomic(policy.maxDailyAtomic)) fail('DAILY_LIMIT');
  if (cost > atomic(policy.humanApprovalAboveAtomic, true) && !ctx.approved) fail('HUMAN_APPROVAL_REQUIRED');
}
