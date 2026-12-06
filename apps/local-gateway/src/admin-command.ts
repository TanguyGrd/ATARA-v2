import '../../../scripts/runtime-guard.mjs';
import './owner-context.ts';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PaymentStore } from '../../../packages/agent-payment-security/src/store.ts';
import { PaymentError, parsePayment } from '../../../packages/protocol/src/index.ts';
import { paymentDigest, privateDirectory } from '../../../packages/privacy-infrastructure/src/index.ts';

const usage = 'Commands: inspect <request.json> | create-agent <state-dir> <agent-id> <new-token-file> | install-policy <state-dir> <policy.json> | approve <state-dir> <request.json> <reviewed-digest> | set-agent-limit <state-dir> <agent-id> <max-total-atomic> | exposure <state-dir> <agent-id> | set-wallet-limit <state-dir> <max-total-atomic> | revoke-wallet <state-dir> | set-recipient-limit <state-dir> <recipient-id> <max-total-atomic> | bind-recipient <state-dir> <mock-alias> <recipient-id> | revoke-recipient <state-dir> <recipient-id> | exposure-all <state-dir> | verify-accounting <state-dir> | rollback-status <state-dir> | revoke-policy <state-dir> <policy-id> | revoke-agent <state-dir> <agent-id>';
const load = (path: string): unknown => JSON.parse(readFileSync(path,'utf8'));
function main(args: string[]): void {
  const [command, ...rest] = args;
  if (command === 'inspect' && rest.length === 1) {
    const request = parsePayment(load(rest[0]!));
    process.stdout.write(JSON.stringify({ request, reviewedDigest: paymentDigest(request), warning: 'SIMULATION ONLY. Review recipient, amount, fee, agent, policy and expiry before approving.' },null,2)+'\n');
    return;
  }
  const arity: Record<string,number> = { 'create-agent': 3, 'install-policy': 2, 'set-agent-limit': 3, exposure: 2, 'set-wallet-limit': 2, 'revoke-wallet': 1, 'set-recipient-limit': 3, 'bind-recipient': 3, 'revoke-recipient': 2, 'exposure-all': 1, 'rollback-status': 1, 'verify-accounting': 1, approve: 3, 'revoke-policy': 2, 'revoke-agent': 2 };
  if (!command || !Object.hasOwn(arity,command) || rest.length !== arity[command]) throw new Error(usage);
  const store = new PaymentStore(rest[0]!);
  try {
    switch (command) {
      case 'create-agent': {
        const path = resolve(rest[2]!);
        privateDirectory(dirname(path));
        const token = randomBytes(32).toString('base64url');
        writeFileSync(path,token+'\n',{ flag: 'wx', mode: 0o600 });
        try { store.registerAgent(rest[1]!,token); }
        catch (error) { unlinkSync(path); throw error; }
        break;
      }
      case 'set-wallet-limit': store.setWalletLimit(rest[1]!); break;
      case 'revoke-wallet': store.revokeWallet(); break;
      case 'set-recipient-limit': store.setRecipientLimit(rest[1]!,rest[2]!); break;
      case 'bind-recipient': store.bindRecipientAlias(rest[1]!,rest[2]!); break;
      case 'revoke-recipient': store.revokeRecipient(rest[1]!); break;
      case 'exposure-all': process.stdout.write(JSON.stringify(store.walletExposure(),(_,v: unknown) => typeof v === 'bigint' ? v.toString() : v)+'\n'); break;
      case 'verify-accounting': process.stdout.write(JSON.stringify(store.verifyAccounting())+'\n'); break;
      case 'rollback-status': process.stdout.write(JSON.stringify(store.rollbackStatus())+'\n'); break;
      case 'set-agent-limit': store.setAgentLimit(rest[1]!,rest[2]!); break;
      case 'exposure': process.stdout.write(JSON.stringify({ ...store.totalExposure(rest[1]!), protection: store.rollbackStatus() },(_,v: unknown) => typeof v === 'bigint' ? v.toString() : v)+'\n'); break;
      case 'install-policy': store.installPolicy(load(rest[1]!)); break;
      case 'approve': store.approve(load(rest[1]!),rest[2]!,Date.now()); break;
      case 'revoke-policy': store.revokePolicy(rest[1]!); break;
      case 'revoke-agent': store.revokeAgent(rest[1]!); break;
    }
    process.stdout.write('Owner operation completed. No credential printed.\n');
  } finally { store.close(); }
}
try { main(process.argv.slice(2)); }
catch (error) {
  process.stderr.write((error instanceof PaymentError ? error.code : 'OWNER_OPERATION_FAILED. '+usage)+'\n');
  process.exitCode = 1;
}
