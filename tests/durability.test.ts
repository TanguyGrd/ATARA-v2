import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import type { ChildProcess, Serializable } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PaymentStore } from '../packages/agent-payment-security/src/store.ts';
import { code, fixture, payment, NOW, temp } from './support/fixtures.ts';
import { operationalEvent } from '../packages/privacy-infrastructure/src/index.ts';

async function child(): Promise<ChildProcess> {
  const process = fork(fileURLToPath(new URL('./support/reserve-child.ts',import.meta.url)),[],{ stdio: ['ignore','ignore','pipe','ipc'] });
  await new Promise<void>((resolve,reject) => {
    process.once('message',() => resolve());
    process.once('error',reject);
    process.once('exit',() => reject(new Error('child exited before ready')));
  });
  return process;
}
function run(process: ChildProcess, message: Serializable): Promise<string> {
  return new Promise((resolve,reject) => {
    let result: string | undefined;
    process.once('message',(value: { result: string }) => { result = value.result; });
    process.once('error',reject);
    process.once('exit',exit => exit === 0 && result ? resolve(result) : reject(new Error('child failed')));
    process.send(message);
  });
}
test('independent processes cannot overspend a shared budget', { timeout: 15_000 },async t => {
  const f = fixture({ maxTotalAtomic: '1000', maxDailyAtomic: '1000' }); t.after(() => f.cleanup());
  const processes = await Promise.all(Array.from({ length: 6 },() => child()));
  t.after(() => processes.forEach(p => { if (p.exitCode === null) p.kill(); }));
  const outcomes = await Promise.all(processes.map(p => run(p,{ dir: join(f.dir,'state'), token: f.token, payment: payment(), now: NOW })));
  assert.equal(outcomes.filter(value => value === 'reserved').length,1);
  assert.equal(outcomes.filter(value => value === 'TOTAL_LIMIT').length,5);
});
test('abrupt process exit after reservation blocks retry and retains budget', { timeout: 10_000 },async t => {
  const f = fixture({ maxTotalAtomic: '1000', maxDailyAtomic: '1000' }); t.after(() => f.cleanup());
  const p = payment(); const process = await child();
  const exit = new Promise<number | null>(resolve => process.once('exit',resolve));
  process.send({ dir: join(f.dir,'state'), token: f.token, payment: p, now: NOW, crash: true });
  assert.equal(await exit,0);
  assert.equal(f.service.status(f.token,p.requestId).status,'reserved');
  await assert.rejects(f.service.pay(f.token,p),code('DUPLICATE_PAYMENT'));
  await assert.rejects(f.service.pay(f.token,payment({ amountAtomic: '301', maxFeeAtomic: '0' })),code('TOTAL_LIMIT'));
  assert.equal(f.adapter.calls,0);
});
test('private state files are owner-only and symlinks/unsafe modes are refused',t => {
  const dir = temp(); t.after(() => rmSync(dir,{ recursive: true, force: true }));
  const store = new PaymentStore(join(dir,'private'));
  assert.equal(statSync(join(dir,'private')).mode & 0o777,0o700);
  assert.equal(statSync(join(dir,'private/payments.sqlite')).mode & 0o777,0o600);
  store.close();
  chmodSync(join(dir,'private/payments.sqlite'),0o644);
  assert.throws(() => new PaymentStore(join(dir,'private')),code('UNSAFE_STATE_FILE'));
  const unsafe = join(dir,'unsafe'); mkdirSync(unsafe,{ mode: 0o755 });
  chmodSync(unsafe,0o755); // independent of the executor's restrictive umask
  assert.throws(() => new PaymentStore(unsafe),code('UNSAFE_STATE_DIRECTORY'));
  symlinkSync(join(dir,'private'),join(dir,'linked'));
  assert.throws(() => new PaymentStore(join(dir,'linked')),code('UNSAFE_STATE_DIRECTORY'));
  const linkedDb = join(dir,'linked-db'); mkdirSync(linkedDb,{ mode: 0o700 });
  const target = join(dir,'unrelated.txt'); writeFileSync(target,'untouched',{ mode: 0o600 });
  symlinkSync(target,join(linkedDb,'payments.sqlite'));
  assert.throws(() => new PaymentStore(linkedDb));
  assert.equal(readFileSync(target,'utf8'),'untouched');
});
test('operational events contain only allowlisted fixed fields',() => {
  assert.deepEqual(JSON.parse(operationalEvent('gateway_started')),{ event: 'gateway_started', mode: 'simulation' });
});
