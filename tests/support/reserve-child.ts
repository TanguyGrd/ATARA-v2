import { simulationStore } from './simulation-witness.ts';
import { PaymentStore } from '../../packages/agent-payment-security/src/store.ts';
import { PaymentError } from '../../packages/protocol/src/index.ts';
import type { PaymentRequest } from '../../packages/protocol/src/index.ts';

process.send?.({ ready: true });
process.once('message',(message: { dir: string; token: string; payment: PaymentRequest; now: number; crash?: boolean }) => {
  let store: PaymentStore | undefined;
  try {
    store = simulationStore(message.dir);
    store.reserve(message.token,message.payment,message.now);
    if (message.crash) process.exit(0); // committed reservation, no adapter/cleanup
    process.send?.({ result: 'reserved' });
  } catch (error) {
    process.send?.({ result: error instanceof PaymentError ? error.code : 'UNEXPECTED_FAILURE' });
  } finally { store?.close(); process.disconnect(); }
});
