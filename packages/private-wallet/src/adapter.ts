import { fail, parsePayment } from '../../protocol/src/index.ts';
import type { PaymentRequest } from '../../protocol/src/index.ts';

// Future stagenet bridge contract, not a signer and not a wallet implementation.
export interface PaymentAdapter {
  readonly kind: 'mock';
  readonly network: 'monero-stagenet';
  pay(request: Readonly<PaymentRequest>): Promise<{ reference: string }>;
}

export class MockPaymentAdapter implements PaymentAdapter {
  readonly kind = 'mock';
  readonly network = 'monero-stagenet';
  #calls = 0;
  get calls(): number { return this.#calls; }
  async pay(request: Readonly<PaymentRequest>): Promise<{ reference: string }> {
    parsePayment(request);
    this.#calls += 1;
    // Deliberately not an on-chain transaction hash.
    return { reference: `mock:${request.requestId}` };
  }
}

export function assertMockAdapter(adapter: PaymentAdapter): void {
  if (adapter.kind !== 'mock' || adapter.network !== 'monero-stagenet') fail('REAL_ADAPTER_DISABLED', 503);
}
