import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { OutgoingHttpHeaders } from 'node:http';
import { join } from 'node:path';
import { statSync, rmSync } from 'node:fs';
import { startGateway } from '../apps/local-gateway/src/server.ts';
import { fixture, payment, code } from './support/fixtures.ts';

function send(socketPath: string, token: string, options: { method?: string; path?: string; body?: string; headers?: OutgoingHttpHeaders } = {}) {
  return new Promise<{ status: number; body: Record<string,unknown>; headers: OutgoingHttpHeaders }>((resolve,reject) => {
    const req = request({ socketPath, method: options.method ?? 'POST', path: options.path ?? '/v1/payments', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers } },res => {
      let data = '';
      res.on('data',chunk => { data += chunk; });
      res.on('end',() => resolve({ status: res.statusCode!, body: JSON.parse(data), headers: res.headers }));
    });
    req.on('error',reject); req.end(options.body ?? JSON.stringify(payment()));
  });
}
test('local API authenticates, executes once, reports status and refuses owner routes',async t => {
  const f = fixture();
  const { server, socketPath } = await startGateway(f.service,join(f.dir,'ipc'));
  t.after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); f.cleanup(); });
  assert.equal(statSync(socketPath).mode & 0o777,0o600);
  assert.equal(typeof server.address(),'string'); // no TCP port is bound
  const p = payment();
  const success = await send(socketPath,f.token,{ body: JSON.stringify(p) });
  assert.equal(success.status,201); assert.equal(success.body.mode,'simulation');
  assert.equal(success.headers['cache-control'],'no-store');
  assert.equal((await send(socketPath,f.token,{ body: JSON.stringify(p) })).status,409);
  const status = await send(socketPath,f.token,{ method: 'GET', path: '/v1/payments/'+p.requestId, body: '' });
  assert.equal(status.body.status,'completed');
  for (const path of ['/v1/approve','/v1/policies','/v1/revoke','/v1/payments?bypass=true']) assert.equal((await send(socketPath,f.token,{ path })).status,404);
  await assert.rejects(startGateway(f.service,join(f.dir,'ipc')),code('SOCKET_ALREADY_EXISTS'));
});
test('local API refuses browser requests, invalid auth, malformed/large bodies and privilege flags',async t => {
  const f = fixture();
  const { server, socketPath } = await startGateway(f.service,join(f.dir,'ipc'));
  t.after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); f.cleanup(); });
  const cases = [
    { token: '', options: {}, status: 401, error: 'UNAUTHENTICATED' },
    { token: 'a'.repeat(43), options: {}, status: 401, error: 'UNAUTHENTICATED' },
    { options: { headers: { Origin: 'http://malicious.example' } }, status: 403, error: 'BROWSER_REQUEST_DENIED' },
    { options: { headers: { 'Sec-Fetch-Site': 'same-origin' } }, status: 403, error: 'BROWSER_REQUEST_DENIED' },
    { options: { headers: { 'Content-Type': 'text/plain' } }, status: 415, error: 'UNSUPPORTED_CONTENT_TYPE' },
    { options: { headers: { 'Content-Encoding': 'gzip' } }, status: 415, error: 'UNSUPPORTED_CONTENT_TYPE' },
    { options: { body: '{broken json' }, status: 400, error: 'INVALID_JSON' },
    { options: { body: ' '.repeat(8193) }, status: 413, error: 'BODY_TOO_LARGE' },
    { options: { body: JSON.stringify({ ...payment(), humanApproved: true }) }, status: 400, error: 'INVALID_SCHEMA' },
  ];
  for (const c of cases) {
    const result = await send(socketPath,c.token ?? f.token,c.options);
    assert.equal(result.status,c.status); assert.equal(result.body.error,c.error);
    assert.equal(JSON.stringify(result.body).includes(f.token),false);
  }
  assert.equal(f.adapter.calls,0);
});
test('storage failure rejects through API without leaking internals or invoking adapter',async t => {
  const f = fixture();
  const { server, socketPath } = await startGateway(f.service,join(f.dir,'ipc'));
  t.after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); rmSync(f.dir,{ recursive: true, force: true }); });
  f.store.close();
  const result = await send(socketPath,f.token);
  assert.equal(result.status,503);
  assert.deepEqual(result.body,{ error: 'SERVICE_UNAVAILABLE', mode: 'simulation' });
  assert.equal(f.adapter.calls,0);
});
