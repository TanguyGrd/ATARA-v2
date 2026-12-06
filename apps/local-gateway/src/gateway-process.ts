import '../../../scripts/runtime-guard.mjs';
import './owner-context.ts';
import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { PaymentService } from '../../../packages/agent-payment-security/src/service.ts';
import { MockPaymentAdapter } from '../../../packages/private-wallet/src/adapter.ts';
import { operationalEvent } from '../../../packages/privacy-infrastructure/src/index.ts';
import { PaymentError } from '../../../packages/protocol/src/index.ts';
import { startGateway } from './server.ts';

let store: PaymentStore | undefined;
try {
  // A UID check catches deployment mistakes; the Docker boundary remains essential.
  if (process.getuid?.() !== 10001 || process.getgid?.() !== 10003) throw new PaymentError('ISOLATED_GATEWAY_IDENTITY_REQUIRED',503);
  const stateDir = process.env.ATARA_STATE_DIR;
  const socketDir = process.env.ATARA_SOCKET_DIR;
  if (!stateDir || !socketDir) throw new PaymentError('STATE_AND_SOCKET_DIRECTORIES_REQUIRED',503);
  store = new PaymentStore(stateDir);
  const group = process.env.ATARA_SOCKET_GID;
  if (group !== undefined && !/^(0|[1-9][0-9]*)$/.test(group)) throw new PaymentError('UNSAFE_SOCKET_GROUP',503);
  const { server } = await startGateway(new PaymentService(store,new MockPaymentAdapter()),socketDir,group === undefined ? undefined : Number(group));
  process.stdout.write(operationalEvent('gateway_started_blocked')+'\n');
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
