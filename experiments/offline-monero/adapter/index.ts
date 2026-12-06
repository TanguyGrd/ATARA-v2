// EXPERIMENT ONLY. No network transport, keys, real addresses or Monero signing.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { atomic, fail, parsePayment } from '../../../packages/protocol/src/index.ts';
import type { PaymentRequest } from '../../../packages/protocol/src/index.ts';
import { paymentDigest } from '../../../packages/privacy-infrastructure/src/index.ts';

export type FakeTransferStatus = 'pending' | 'completed' | 'failed' | 'unknown';
export type PreparedTransfer = Readonly<{
  mode: 'offline-fake';
  request: PaymentRequest;
  feeAtomic: string;
  requiredConfirmations: '10';
  intentDigest: string;
  unsignedTxset: string;
  transfer: Readonly<{ amount: string; fee: string; unsigned_txset: string; tx_metadata: string }>;
  description: Readonly<{ recipients: readonly Readonly<{ address: string; amount: string }>[]; fee: string; unlock_time: '0'; change_amount: '0' }>;
}>;
export type FakeSubmissionProof = { intentDigest: string; signed_txset: string };
export type FakeTransferReceipt = { mode: 'offline-fake'; status: FakeTransferStatus; txHash: string; rpc: { tx_hash_list: string[] } | null };
export type BalanceView = { balance: string; unlocked_balance: string; multisig_import_needed: false; time_to_unlock: '0'; blocks_to_unlock: '0' };

function digest(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_FAKE_RPC_SCHEMA', 503);
  return value as Record<string, unknown>;
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || Object.keys(value).some(k => !keys.includes(k))) fail('INVALID_FAKE_RPC_SCHEMA', 503);
}
// Financial RPC values may arrive as losslessly parsed bigint or normalized
// canonical decimal strings. A JS number is never accepted, even when safe.
export function rpcAtomic(value: unknown, allowZero = true): string {
  return atomic(typeof value === 'bigint' ? value.toString() : value, allowZero).toString();
}
// Native JSON source revival recovers each *original* numeric token before it
// can affect an amount. Floats, exponents, negatives and unavailable source fail.
export function parseRpcJson(source: string): unknown {
  if (typeof source !== 'string' || source.length > 1_000_000) fail('INVALID_FAKE_RPC_JSON', 503);
  try {
    return JSON.parse(source, function (_key: string, value: unknown, context?: { source?: string }) {
      if (typeof value !== 'number') return value;
      if (!context?.source || !/^(0|[1-9][0-9]*)$/.test(context.source)) fail('INEXACT_RPC_NUMBER', 503);
      return BigInt(context.source);
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error) throw error;
    fail('INVALID_FAKE_RPC_JSON', 503);
  }
}
export function stringifyRpcJson(value: unknown): string {
  const raw = (JSON as unknown as { rawJSON: (source: string) => unknown }).rawJSON;
  return JSON.stringify(value, (_key, item: unknown) => typeof item === 'bigint' ? raw(rpcAtomic(item)) : item);
}

export function transferRpcRequest(value: unknown): Readonly<Record<string, unknown>> {
  const p = parsePayment(value);
  return Object.freeze({ jsonrpc: '2.0', id: p.requestId, method: 'transfer', params: Object.freeze({
    destinations: Object.freeze([Object.freeze({ address: p.recipient, amount: BigInt(p.amountAtomic) })]),
    account_index: 0, priority: 0, unlock_time: 0n, get_tx_key: false,
    do_not_relay: true, get_tx_hex: true, get_tx_metadata: true,
  }) });
}

function buildPrepared(request: PaymentRequest, feeAtomic: string): PreparedTransfer {
  const p = parsePayment(request);
  const fee = rpcAtomic(feeAtomic);
  if (BigInt(fee) > BigInt(p.maxFeeAtomic)) fail('FEE_LIMIT_EXCEEDED', 403);
  const intentDigest = digest(JSON.stringify(['atara-offline-monero-intent-v1', paymentDigest(p), p.recipient, p.amountAtomic, fee, '0', '0', '10']));
  // Intentionally NOT a Monero unsigned_txset/transaction. No valid hex, no keys.
  const unsignedTxset = `fake-unsigned:${intentDigest}`;
  return Object.freeze({
    mode: 'offline-fake', request: p, feeAtomic: fee, requiredConfirmations: '10', intentDigest, unsignedTxset,
    transfer: Object.freeze({ amount: p.amountAtomic, fee, unsigned_txset: unsignedTxset, tx_metadata: `fake-metadata:${intentDigest}` }),
    description: Object.freeze({ recipients: Object.freeze([Object.freeze({ address: p.recipient, amount: p.amountAtomic })]), fee, unlock_time: '0', change_amount: '0' }),
  });
}
export function assertPrepared(value: unknown): PreparedTransfer {
  const v = record(value);
  exactKeys(v, ['mode', 'request', 'feeAtomic', 'requiredConfirmations', 'intentDigest', 'unsignedTxset', 'transfer', 'description']);
  const expected = buildPrepared(parsePayment(v.request), rpcAtomic(v.feeAtomic));
  const t = record(v.transfer); exactKeys(t, ['amount', 'fee', 'unsigned_txset', 'tx_metadata']);
  const d = record(v.description); exactKeys(d, ['recipients', 'fee', 'unlock_time', 'change_amount']);
  if (!Array.isArray(d.recipients) || d.recipients.length !== 1) fail('PREPARED_INTENT_MISMATCH', 403);
  const to = record(d.recipients[0]); exactKeys(to, ['address', 'amount']);
  if (v.mode !== expected.mode || v.requiredConfirmations !== expected.requiredConfirmations || v.intentDigest !== expected.intentDigest || v.unsignedTxset !== expected.unsignedTxset ||
      t.amount !== expected.transfer.amount || t.fee !== expected.transfer.fee || t.unsigned_txset !== expected.transfer.unsigned_txset || t.tx_metadata !== expected.transfer.tx_metadata ||
      to.address !== expected.request.recipient || to.amount !== expected.request.amountAtomic || d.fee !== expected.feeAtomic || d.unlock_time !== '0' || d.change_amount !== '0') fail('PREPARED_INTENT_MISMATCH', 403);
  return expected;
}

// Normalize only the relevant, explicitly requested response fields. A transfer
// amount is not proof of its destination: describe_transfer must agree too.
export function prepareFromRpc(request: unknown, transferValue: unknown, descriptionValue: unknown): PreparedTransfer {
  const p = parsePayment(request), t = record(transferValue), d = record(descriptionValue);
  for (const key of ['amount', 'fee', 'unsigned_txset']) if (!(key in t)) fail('RPC_PREPARATION_DATA_MISSING', 503);
  if (!Array.isArray(d.desc) || d.desc.length !== 1) fail('RPC_PREPARATION_DATA_MISSING', 503);
  const desc = record(d.desc[0]);
  if (!Array.isArray(desc.recipients) || desc.recipients.length !== 1 || !('fee' in desc) || !('unlock_time' in desc) || !('change_amount' in desc)) fail('RPC_PREPARATION_DATA_MISSING', 503);
  const recipient = record(desc.recipients[0]);
  const prepared = buildPrepared(p, rpcAtomic(t.fee));
  if (rpcAtomic(t.amount, false) !== p.amountAtomic || recipient.address !== p.recipient || rpcAtomic(recipient.amount, false) !== p.amountAtomic ||
      rpcAtomic(desc.fee) !== prepared.feeAtomic || rpcAtomic(desc.unlock_time) !== '0' || rpcAtomic(desc.change_amount) !== '0' ||
      t.unsigned_txset !== prepared.unsignedTxset) fail('RPC_INTENT_MISMATCH', 503);
  return prepared;
}

export function statusFromTransfers(preparedValue: unknown, txHash: string, value: unknown): FakeTransferStatus {
  const p = assertPrepared(preparedValue);
  let response: Record<string, unknown>;
  try { response = record(value); } catch { return 'unknown'; }
  if (txHash !== digest(`atara-fake-tx-v1:${p.intentDigest}`)) return 'unknown';
  const matches: { category: string; row: Record<string, unknown> }[] = [];
  for (const category of ['pending', 'out', 'failed', 'pool', 'in']) {
    const rows = response[category];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) return 'unknown';
    for (const rowValue of rows) {
      let row: Record<string, unknown>;
      try { row = record(rowValue); } catch { return 'unknown'; }
      if (row.txid === txHash) matches.push({ category, row });
    }
  }
  if (matches.length !== 1) return 'unknown';
  const { category, row } = matches[0]!;
  // Missing destinations after wallet restore is expected; never infer them
  // from txid or address. The local record alone is not fresh external evidence.
  if (row.double_spend_seen !== false || row.type !== category || !Array.isArray(row.destinations) || row.destinations.length !== 1 ||
      !('amount' in row) || !('fee' in row) || !('confirmations' in row) || !('unlock_time' in row)) return 'unknown';
  try {
    const to = record(row.destinations[0]);
    if (to.address !== p.request.recipient || rpcAtomic(to.amount, false) !== p.request.amountAtomic || rpcAtomic(row.amount, false) !== p.request.amountAtomic ||
        rpcAtomic(row.fee) !== p.feeAtomic || rpcAtomic(row.unlock_time) !== '0') return 'unknown';
    const confirmations = BigInt(rpcAtomic(row.confirmations));
    if (category === 'out') return confirmations >= BigInt(p.requiredConfirmations) ? 'completed' : 'pending';
    if (category === 'pending') return confirmations === 0n ? 'pending' : 'unknown';
    if (category === 'failed') return confirmations === 0n ? 'failed' : 'unknown';
  } catch { return 'unknown'; }
  return 'unknown';
}

export class FakeMoneroWalletRpcAdapter {
  readonly mode = 'offline-fake' as const;
  #db: DatabaseSync;
  #fee: string;
  #outcome: FakeTransferStatus;
  constructor(options: { dbPath?: string; feeAtomic?: string; balanceAtomic?: string; outcome?: FakeTransferStatus } = {}) {
    this.#fee = rpcAtomic(options.feeAtomic ?? '1');
    this.#outcome = options.outcome ?? 'pending';
    if (!['pending', 'completed', 'failed', 'unknown'].includes(this.#outcome)) fail('INVALID_FAKE_OUTCOME', 400);
    const path = options.dbPath ?? ':memory:';
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.#db = new DatabaseSync(path);
    this.#db.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS wallet (singleton INTEGER PRIMARY KEY CHECK(singleton=1), available TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS transfers (txid TEXT PRIMARY KEY, intent_digest TEXT UNIQUE NOT NULL, prepared TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','completed','failed','unknown'))) STRICT;`);
    this.#db.prepare('INSERT INTO wallet VALUES (1,?) ON CONFLICT(singleton) DO NOTHING').run(rpcAtomic(options.balanceAtomic ?? '18446744073709551615'));
  }
  getBalance(): BalanceView {
    const amount = rpcAtomic(this.#db.prepare('SELECT available FROM wallet WHERE singleton=1').get()?.available);
    return { balance: amount, unlocked_balance: amount, multisig_import_needed: false, time_to_unlock: '0', blocks_to_unlock: '0' };
  }
  prepare(value: unknown): PreparedTransfer {
    // Agent-visible preparation cannot act as an oracle for private aggregate
    // wallet balance. Funds are checked atomically only at authorized submit.
    return buildPrepared(parsePayment(value), this.#fee);
  }
  // The orchestrator must authenticate the signer's real IPC response first.
  // This artifact check is a fictitious transaction format, NOT a signature.
  submit(value: unknown, proofValue: unknown): FakeTransferReceipt {
    const p = assertPrepared(value), proof = record(proofValue);
    exactKeys(proof, ['intentDigest', 'signed_txset']);
    if (proof.intentDigest !== p.intentDigest || proof.signed_txset !== `fake-signed:${p.intentDigest}`) fail('INVALID_FAKE_SIGNATURE', 403);
    const txHash = digest(`atara-fake-tx-v1:${p.intentDigest}`);
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      if (this.#db.prepare('SELECT 1 FROM transfers WHERE intent_digest=?').get(p.intentDigest)) fail('FAKE_TRANSACTION_ALREADY_SUBMITTED', 409);
      const cost = BigInt(p.request.amountAtomic) + BigInt(p.feeAtomic), balance = BigInt(this.getBalance().unlocked_balance);
      if (cost > balance) fail('FAKE_INSUFFICIENT_UNLOCKED_BALANCE', 403);
      this.#db.prepare('INSERT INTO transfers VALUES (?,?,?,?)').run(txHash, p.intentDigest, JSON.stringify(p), this.#outcome);
      // Reserve even a failed/ambiguous attempt; no automatic budget release.
      this.#db.prepare('UPDATE wallet SET available=? WHERE singleton=1').run((balance - cost).toString());
      this.#db.exec('COMMIT');
    } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
    return { mode: this.mode, status: this.#outcome, txHash, rpc: this.#outcome === 'unknown' ? null : { tx_hash_list: [txHash] } };
  }
  // Fixture-only observation; unknown/missing/contradictory data never triggers
  // re-submission. In a real adapter this would require a trusted node policy.
  getTransfers(): Record<string, unknown[]> {
    const result: Record<string, unknown[]> = { pending: [], out: [], failed: [] };
    for (const row of this.#db.prepare('SELECT txid,prepared,state FROM transfers ORDER BY txid').iterate()) {
      const p = assertPrepared(JSON.parse(String(row.prepared)));
      if (row.state === 'unknown') continue;
      const category = row.state === 'completed' ? 'out' : String(row.state);
      result[category]!.push({ txid: row.txid, type: category, amount: p.request.amountAtomic, fee: p.feeAtomic,
        destinations: [{ address: p.request.recipient, amount: p.request.amountAtomic }], confirmations: category === 'out' ? '10' : '0', unlock_time: '0', double_spend_seen: false });
    }
    return result;
  }
  observe(prepared: unknown, txHash: string, response: unknown = this.getTransfers()): FakeTransferStatus { return statusFromTransfers(prepared, txHash, response); }
  simulateConfirmation(txHash: string): void {
    const result = this.#db.prepare("UPDATE transfers SET state='completed' WHERE txid=? AND state='pending'").run(txHash);
    if (result.changes !== 1) fail('INVALID_FAKE_TRANSACTION_STATE', 409);
  }
  close(): void { this.#db.close(); }
}
