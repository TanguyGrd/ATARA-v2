// Wire values are exact integer strings in atomic XMR units (1 XMR = 10^12).
// This delivery accepts mock aliases only; it cannot accept a real wallet address.
export type PaymentRequest = {
  version: 1;
  requestId: string;
  paymentId: string;
  policyId: string;
  agentId: string;
  nonce: string;
  network: 'monero-stagenet';
  asset: 'XMR';
  recipient: string;
  amountAtomic: string;
  maxFeeAtomic: string;
  createdAt: number;
  expiresAt: number;
};

export type Policy = {
  id: string;
  agentId: string;
  network: 'monero-stagenet';
  asset: 'XMR';
  recipients: string[];
  startsAt: number;
  expiresAt: number;
  maxPerPaymentAtomic: string;
  maxTotalAtomic: string;
  maxDailyAtomic: string;
  // 0 means every positive payment needs an out-of-band human approval.
  humanApprovalAboveAtomic: string;
};

export class PaymentError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status = 403) {
    super(code);
    this.name = 'PaymentError';
    this.code = code;
    this.status = status;
  }
}

export const MAX_ATOMIC = (1n << 64n) - 1n;
export const REQUEST_TTL_MS = 120_000;
export function fail(code: string, status = 403): never { throw new PaymentError(code, status); }
export function id(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value);
}
export function time(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}
export function atomic(value: unknown, allowZero = false): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value)) fail('INVALID_AMOUNT', 400);
  const result = BigInt(value);
  if (result > MAX_ATOMIC || (!allowZero && result === 0n)) fail('INVALID_AMOUNT', 400);
  return result;
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_SCHEMA', 400);
  const record = value as Record<string, unknown>;
  const found = Object.keys(record);
  if (found.length !== keys.length || found.some(key => !keys.includes(key))) fail('INVALID_SCHEMA', 400);
  return record;
}
export function mockRecipient(value: unknown): value is string {
  return typeof value === 'string' && /^mock:[A-Za-z0-9_-]{1,64}$/.test(value);
}
export function parsePayment(value: unknown): PaymentRequest {
  const p = object(value, ['version','requestId','paymentId','policyId','agentId','nonce','network','asset','recipient','amountAtomic','maxFeeAtomic','createdAt','expiresAt']);
  if (p.version !== 1 || !['requestId','paymentId','policyId','agentId'].every(key => id(p[key])) ||
      typeof p.nonce !== 'string' || !/^[A-Za-z0-9_-]{16,96}$/.test(p.nonce) || !mockRecipient(p.recipient) ||
      !time(p.createdAt) || !time(p.expiresAt)) fail('INVALID_SCHEMA', 400);
  if (p.network !== 'monero-stagenet' || p.asset !== 'XMR') fail('UNSUPPORTED_NETWORK_OR_ASSET', 400);
  const cost = atomic(p.amountAtomic) + atomic(p.maxFeeAtomic, true);
  if (cost > MAX_ATOMIC) fail('INVALID_AMOUNT', 400);
  if (p.expiresAt <= p.createdAt || p.expiresAt - p.createdAt > REQUEST_TTL_MS) fail('INVALID_REQUEST_WINDOW', 400);
  // Copy primitives: callers cannot mutate the payload during an async payment.
  return Object.freeze({ ...p }) as PaymentRequest;
}
export function parsePolicy(value: unknown): Policy {
  const p = object(value, ['id','agentId','network','asset','recipients','startsAt','expiresAt','maxPerPaymentAtomic','maxTotalAtomic','maxDailyAtomic','humanApprovalAboveAtomic']);
  if (!id(p.id) || !id(p.agentId) || p.network !== 'monero-stagenet' || p.asset !== 'XMR' ||
      !time(p.startsAt) || !time(p.expiresAt) || p.expiresAt <= p.startsAt ||
      !Array.isArray(p.recipients) || p.recipients.length < 1 || p.recipients.length > 100 ||
      !p.recipients.every(mockRecipient) || new Set(p.recipients).size !== p.recipients.length) fail('INVALID_POLICY', 400);
  const per = atomic(p.maxPerPaymentAtomic);
  const total = atomic(p.maxTotalAtomic);
  const daily = atomic(p.maxDailyAtomic);
  const human = atomic(p.humanApprovalAboveAtomic, true);
  if (per > total || per > daily || human > per) fail('INVALID_POLICY', 400);
  return Object.freeze({ ...p, recipients: Object.freeze([...p.recipients]) }) as unknown as Policy;
}
