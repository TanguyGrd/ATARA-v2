import { assertMockAdapter } from '../../private-wallet/src/adapter.ts';
import type { PaymentAdapter } from '../../private-wallet/src/adapter.ts';
import { PaymentStore } from './store.ts';
import type { Receipt } from './store.ts';
import { fail } from '../../protocol/src/index.ts';

export class PaymentService {
  #store: PaymentStore;
  #adapter: PaymentAdapter;
  #clock: () => number;
  constructor(store: PaymentStore, adapter: PaymentAdapter, clock: () => number = Date.now) {
    assertMockAdapter(adapter);
    this.#store = store;
    this.#adapter = adapter;
    this.#clock = clock;
  }
  authenticate(token: string): void { this.#store.authenticate(token); }
  async pay(token: string, value: unknown): Promise<Receipt> {
    this.#store.assertPaymentExecution();
    // Commit reservation before adapter invocation. No retry on uncertain state.
    const p = this.#store.reserve(token,value,this.#clock());
    try {
      assertMockAdapter(this.#adapter);
      const result = await this.#adapter.pay(p);
      this.#store.complete(p.requestId,result.reference);
    } catch {
      // If this write fails too, the durable 'reserved' row still blocks retry.
      try { this.#store.markUnknown(p.requestId); } catch { /* fail closed */ }
      fail('PAYMENT_OUTCOME_UNKNOWN', 503);
    }
    return this.#store.status(token,p.requestId);
  }
  status(token: string, requestId: string): Receipt { return this.#store.status(token,requestId); }
}
