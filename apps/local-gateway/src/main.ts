import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../../packages/private-wallet/src/adapter.ts';
import { operationalEvent } from '../../../packages/privacy-infrastructure/src/index.ts';
import { PaymentError } from '../../../packages/protocol/src/index.ts';
import { startGateway } from './server.ts';

let store: PaymentStore | undefined;
try {
  const stateDir = process.env.ATARA_STATE_DIR;
  const socketDir = process.env.ATARA_SOCKET_DIR;
  if (!stateDir || !socketDir) throw new PaymentError('STATE_AND_SOCKET_DIRECTORIES_REQUIRED',503);
  store = new PaymentStore(stateDir);
  const { server } = await startGateway(new PaymentService(store,new MockPaymentAdapter()),socketDir);
  process.stdout.write(operationalEvent('gateway_started')+'\n');
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => {
      store?.close();
      process.stdout.write(operationalEvent('gateway_stopped')+'\n');
    });
  };
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
} catch (error) {
  store?.close();
  process.stderr.write((error instanceof PaymentError ? error.code : 'GATEWAY_START_FAILED')+'\n');
  process.exitCode = 1;
}
