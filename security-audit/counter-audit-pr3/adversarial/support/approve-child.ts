import { readFileSync } from 'node:fs';
import { PaymentStore } from '../../../../packages/agent-payment-security/src/store.ts';
import { PaymentError } from '../../../../packages/protocol/src/index.ts';
import type { PaymentRequest } from '../../../../packages/protocol/src/index.ts';

process.send?.({ ready: true });
process.once('message', (message: { dir: string; payloadFile: string; digest: string; now: number }) => {
  let store: PaymentStore | undefined;
  try {
    store = new PaymentStore(message.dir);
    const payment = JSON.parse(readFileSync(message.payloadFile, 'utf8')) as PaymentRequest;
    store.approve(payment, message.digest, message.now);
    process.send?.({ result: 'OK' });
  } catch (error) {
    process.send?.({ result: error instanceof PaymentError ? error.code : 'UNEXPECTED_FAILURE:' + (error as Error)?.message });
  } finally { store?.close(); process.disconnect(); }
});
