import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { FakeMoneroWalletRpcAdapter, assertPrepared, parseRpcJson, prepareFromRpc, rpcAtomic, statusFromTransfers, stringifyRpcJson, transferRpcRequest } from '../experiments/offline-monero/adapter/index.ts';
import { code, payment, temp } from './support/fixtures.ts';

test('offline adapter preserves values above 2^53 and emits exact numeric RPC tokens', () => {
  const adapter = new FakeMoneroWalletRpcAdapter({ balanceAtomic: '18446744073709551615', feeAtomic: '987654321' });
  try {
    const request = payment({ amountAtomic: '9007199254740993', maxFeeAtomic: '987654321' });
    const prepared = adapter.prepare(request);
    assert.equal(prepared.request.amountAtomic, '9007199254740993');
    const json = stringifyRpcJson(transferRpcRequest(request));
    assert.match(json, /"amount":9007199254740993/);
    const decoded = parseRpcJson(json) as { params: { destinations: { amount: bigint }[] } };
    assert.equal(decoded.params.destinations[0]!.amount, 9007199254740993n);
    assert.equal(rpcAtomic((parseRpcJson('{"balance":18446744073709551615}') as { balance: bigint }).balance), '18446744073709551615');
  } finally { adapter.close(); }
});

test('RPC numbers cannot pass through Number or noncanonical numeric strings', () => {
  for (const value of [1, 9007199254740992, '01', '1.0', '1e3', '-1', '18446744073709551616', null]) assert.throws(() => rpcAtomic(value), code('INVALID_AMOUNT'));
  for (const source of ['{"amount":1.2}', '{"amount":1e3}', '{"amount":-1}']) assert.throws(() => parseRpcJson(source), code('INEXACT_RPC_NUMBER'));
  assert.throws(() => parseRpcJson('{'), code('INVALID_FAKE_RPC_JSON'));
});

test('prepared intent binds exact fee, recipient, amount, unlock and unsigned artifact', () => {
  const adapter = new FakeMoneroWalletRpcAdapter({ feeAtomic: '5' });
  try {
    const prepared = adapter.prepare(payment());
    assert.ok(Object.isFrozen(prepared));
    assert.equal(assertPrepared(JSON.parse(JSON.stringify(prepared))).intentDigest, prepared.intentDigest);
    const variants = [
      { ...prepared, feeAtomic: '6' },
      { ...prepared, request: { ...prepared.request, amountAtomic: '601' } },
      { ...prepared, request: { ...prepared.request, recipient: 'mock:evil' } },
      { ...prepared, transfer: { ...prepared.transfer, fee: '6' } },
      { ...prepared, description: { ...prepared.description, unlock_time: '1' } },
      { ...prepared, unsignedTxset: 'fake-unsigned:evil' },
    ];
    for (const value of variants) assert.throws(() => assertPrepared(value), code('PREPARED_INTENT_MISMATCH'));
    assert.throws(() => adapter.prepare(payment({ maxFeeAtomic: '4' })), code('FEE_LIMIT_EXCEEDED'));
    assert.throws(() => adapter.prepare(payment({ recipient: 'real-monero-address' })), code('INVALID_SCHEMA'));
  } finally { adapter.close(); }
});

test('transfer and describe_transfer must independently match; missing preparation data blocks', () => {
  const adapter = new FakeMoneroWalletRpcAdapter({ feeAtomic: '5' });
  try {
    const prepared = adapter.prepare(payment());
    const transfer = { ...prepared.transfer };
    const desc = { desc: [{ ...prepared.description }] };
    assert.equal(prepareFromRpc(prepared.request, transfer, desc).intentDigest, prepared.intentDigest);
    const { fee: _fee, ...withoutFee } = transfer;
    assert.throws(() => prepareFromRpc(prepared.request, withoutFee, desc), code('RPC_PREPARATION_DATA_MISSING'));
    assert.throws(() => prepareFromRpc(prepared.request, transfer, { desc: [] }), code('RPC_PREPARATION_DATA_MISSING'));
    assert.throws(() => prepareFromRpc(prepared.request, { ...transfer, amount: '601' }, desc), code('RPC_INTENT_MISMATCH'));
    assert.throws(() => prepareFromRpc(prepared.request, transfer, { desc: [{ ...prepared.description, recipients: [{ address: 'mock:other', amount: '600' }] }] }), code('RPC_INTENT_MISMATCH'));
    assert.throws(() => prepareFromRpc(prepared.request, transfer, { desc: [{ ...prepared.description, fee: '6' }] }), code('RPC_INTENT_MISMATCH'));
  } finally { adapter.close(); }
});

test('submission requires bound fake artifact and persists replay rejection across adapter restart', () => {
  const directory = temp(), dbPath = join(directory, 'fake-wallet.sqlite');
  let adapter = new FakeMoneroWalletRpcAdapter({ dbPath, balanceAtomic: '1000', feeAtomic: '5' });
  try {
    const prepared = adapter.prepare(payment());
    assert.throws(() => adapter.submit(prepared, { intentDigest: prepared.intentDigest, signed_txset: 'fake-signed:other' }), code('INVALID_FAKE_SIGNATURE'));
    assert.equal(adapter.getBalance().balance, '1000');
    const proof = { intentDigest: prepared.intentDigest, signed_txset: `fake-signed:${prepared.intentDigest}` };
    const receipt = adapter.submit(prepared, proof);
    assert.equal(receipt.status, 'pending');
    assert.equal(adapter.getBalance().balance, '395');
    assert.equal(adapter.observe(prepared, receipt.txHash), 'pending');
    adapter.simulateConfirmation(receipt.txHash);
    assert.equal(adapter.observe(prepared, receipt.txHash), 'completed');
    adapter.close(); adapter = new FakeMoneroWalletRpcAdapter({ dbPath });
    assert.equal(adapter.getBalance().balance, '395');
    assert.throws(() => adapter.submit(prepared, proof), code('FAKE_TRANSACTION_ALREADY_SUBMITTED'));
  } finally { adapter.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('wallet restore with missing destinations, missing fees or no transfer remains unknown', () => {
  const adapter = new FakeMoneroWalletRpcAdapter({ outcome: 'completed' });
  try {
    const prepared = adapter.prepare(payment());
    const receipt = adapter.submit(prepared, { intentDigest: prepared.intentDigest, signed_txset: `fake-signed:${prepared.intentDigest}` });
    const out = adapter.getTransfers().out![0] as Record<string, unknown>;
    const { destinations: _destinations, ...restored } = out;
    const { fee: _fee, ...withoutFee } = out;
    assert.equal(statusFromTransfers(prepared, receipt.txHash, { out: [restored] }), 'unknown');
    assert.equal(statusFromTransfers(prepared, receipt.txHash, { out: [withoutFee] }), 'unknown');
    assert.equal(statusFromTransfers(prepared, receipt.txHash, {}), 'unknown');
    assert.equal(statusFromTransfers(prepared, receipt.txHash, null), 'unknown');
    for (const malformed of [null, 42, 'not-a-transfer', [], { ...out, destinations: [null] }]) assert.equal(statusFromTransfers(prepared, receipt.txHash, { out: [malformed] }), 'unknown');
    assert.equal(statusFromTransfers(prepared, receipt.txHash, { out: [out], pending: [{ ...out, type: 'pending' }] }), 'unknown');
    assert.equal(statusFromTransfers(prepared, receipt.txHash, { out: [{ ...out, double_spend_seen: true }] }), 'unknown');
    assert.equal(statusFromTransfers(prepared, receipt.txHash, { out: [{ ...out, amount: '601' }] }), 'unknown');
    assert.equal(statusFromTransfers(prepared, receipt.txHash, { out: [{ ...out, confirmations: '9' }] }), 'pending');
  } finally { adapter.close(); }
});

test('agent-visible preparation does not reveal private balance; authorized submit enforces funds atomically', () => {
  const adapter = new FakeMoneroWalletRpcAdapter({ balanceAtomic: '1', feeAtomic: '5' });
  try {
    const prepared = adapter.prepare(payment());
    assert.equal(prepared.request.amountAtomic, '600');
    assert.equal(prepared.feeAtomic, '5');
    assert.throws(() => adapter.submit(prepared, { intentDigest: prepared.intentDigest, signed_txset: `fake-signed:${prepared.intentDigest}` }), code('FAKE_INSUFFICIENT_UNLOCKED_BALANCE'));
    assert.equal(adapter.getBalance().balance, '1');
    assert.deepEqual(adapter.getTransfers(), { pending: [], out: [], failed: [] });
  } finally { adapter.close(); }
});

test('failed and ambiguous fake submissions retain exposure and are never automatically retried', () => {
  for (const outcome of ['failed', 'unknown'] as const) {
    const adapter = new FakeMoneroWalletRpcAdapter({ balanceAtomic: '1000', feeAtomic: '5', outcome });
    try {
      const prepared = adapter.prepare(payment());
      const proof = { intentDigest: prepared.intentDigest, signed_txset: `fake-signed:${prepared.intentDigest}` };
      const receipt = adapter.submit(prepared, proof);
      assert.equal(receipt.status, outcome);
      assert.equal(adapter.observe(prepared, receipt.txHash), outcome);
      assert.equal(adapter.getBalance().balance, '395');
      assert.throws(() => adapter.submit(prepared, proof), code('FAKE_TRANSACTION_ALREADY_SUBMITTED'));
    } finally { adapter.close(); }
  }
});
