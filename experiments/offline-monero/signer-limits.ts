// Owner-side configuration for the offline experiment. One signer domain = one
// wallet. Its gateway is pinned by FreshnessClient, never selected by a grant.
import type { DatabaseSync } from 'node:sqlite';
import { atomic, fail, id, mockRecipient, parsePolicy } from '../../packages/protocol/src/index.ts';
import type { PaymentRequest } from '../../packages/protocol/src/index.ts';
import { assertPrepared } from './adapter/index.ts';
import type { PreparedTransfer } from './adapter/index.ts';

type Limit = { id: string; limit: string };
export type SignerLimits = {
  wallet: string;
  agents: readonly Limit[];
  recipients: readonly (Limit & { aliases: readonly string[] })[];
};

function resolveRecipient(db: DatabaseSync, alias: string): string {
  const resolved = db.prepare('SELECT recipient_id FROM signer_aliases WHERE alias=?').get(alias);
  if (!id(resolved?.recipient_id)) fail('RECIPIENT_LIMIT_REQUIRED');
  return resolved.recipient_id;
}

function maximum(db: DatabaseSync, scope: 'WALLET' | 'AGENT' | 'RECIPIENT', key: string): bigint {
  const limit = db.prepare('SELECT ceiling FROM signer_limits WHERE scope=? AND subject=?').get(scope, key);
  if (!limit) fail(`${scope}_LIMIT_REQUIRED`);
  return atomic(limit.ceiling, true);
}

// GuardedDomain publishes clock changes even on refusal. Keep our financial
// writes all-or-nothing, including when a SQLite trigger fails after a write.
function atomicWrite(db: DatabaseSync, write: () => void): void {
  db.exec('SAVEPOINT signer_write');
  try {
    write();
    db.exec('RELEASE signer_write');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK TO signer_write; RELEASE signer_write');
    throw error;
  }
}

// One-time operation before initial enrollment, or inside GuardedDomain.run
// for an existing domain. Never called by the IPC handlers or during sign().
export function installSignerLimits(db: DatabaseSync, config: SignerLimits, history: readonly PreparedTransfer[] = []): void {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='signer_limits'").get()) fail('SIGNER_LIMITS_ALREADY_INSTALLED', 409);
  if (!db.isTransaction && db.prepare('SELECT 1 FROM used').get()) fail('SIGNER_MIGRATION_REQUIRES_DOMAIN', 503);
  atomicWrite(db, () => {
    db.exec(`
      CREATE TABLE signer_limits(
        scope TEXT NOT NULL CHECK(scope IN ('WALLET','AGENT','RECIPIENT')),
        subject TEXT NOT NULL, ceiling TEXT NOT NULL, PRIMARY KEY(scope,subject)
      ) STRICT;
      CREATE TABLE signer_aliases(alias TEXT PRIMARY KEY, recipient_id TEXT NOT NULL) STRICT;
      ALTER TABLE used ADD COLUMN agent_id TEXT NOT NULL DEFAULT '';
      ALTER TABLE used ADD COLUMN recipient_id TEXT NOT NULL DEFAULT '';
    `);
    const put = db.prepare('INSERT INTO signer_limits VALUES(?,?,?)');
    put.run('WALLET', 'local', atomic(config.wallet, true).toString());
    for (const agent of config.agents) {
      if (!id(agent.id)) fail('INVALID_SIGNER_AGENT');
      put.run('AGENT', agent.id, atomic(agent.limit, true).toString());
    }
    const bind = db.prepare('INSERT INTO signer_aliases VALUES(?,?)');
    for (const recipient of config.recipients) {
      if (!id(recipient.id) || !recipient.aliases.length) fail('INVALID_SIGNER_RECIPIENT');
      put.run('RECIPIENT', recipient.id, atomic(recipient.limit, true).toString());
      for (const alias of recipient.aliases) {
        if (!mockRecipient(alias)) fail('INVALID_SIGNER_ALIAS');
        bind.run(alias, recipient.id);
      }
    }

    // Only the original prepared transfer proves which of a policy's aliases
    // was used. Never choose the first alias or reset an unattributed expense.
    const attribute = db.prepare(`UPDATE used SET agent_id=?, recipient_id=?
      WHERE digest=? AND request_id=? AND payment_id=? AND nonce=? AND policy_id=? AND cost=?
      AND agent_id='' AND recipient_id=''`);
    for (const value of history) {
      const prepared = assertPrepared(value), p = prepared.request;
      const owner = db.prepare('SELECT document FROM ownerpolicies WHERE id=?').get(p.policyId);
      if (!owner) fail('SIGNER_HISTORY_MISMATCH', 503);
      const policy = parsePolicy(JSON.parse(String(owner.document)));
      if (policy.id !== p.policyId || policy.agentId !== p.agentId || !policy.recipients.includes(p.recipient)) {
        fail('SIGNER_HISTORY_MISMATCH', 503);
      }
      maximum(db, 'AGENT', p.agentId);
      const recipient = resolveRecipient(db, p.recipient);
      const cost = atomic(p.amountAtomic) + atomic(p.maxFeeAtomic, true);
      const result = attribute.run(p.agentId, recipient, prepared.intentDigest, p.requestId,
        p.paymentId, p.nonce, p.policyId, cost.toString());
      if (result.changes !== 1) fail('SIGNER_HISTORY_MISMATCH', 503);
    }
    if (db.prepare("SELECT 1 FROM used WHERE agent_id='' OR recipient_id=''").get()) {
      fail('SIGNER_HISTORY_MISSING', 503);
    }
  });
}

// Called after the independent policy checks, under the same BEGIN IMMEDIATE.
// Count every consumed proof forever, including revoked policies and responses
// lost after consumption. One INSERT binds all three scopes to the replay keys.
export function consumeSignerBudget(db: DatabaseSync, p: PaymentRequest, digest: string, now: number): void {
  if (!db.isTransaction) fail('SIGNER_TRANSACTION_REQUIRED', 503);
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='signer_limits'").get()) {
    fail('SIGNER_LIMITS_REQUIRED', 503);
  }
  const recipient = resolveRecipient(db, p.recipient);
  const cost = atomic(p.amountAtomic) + atomic(p.maxFeeAtomic, true);
  let walletTotal = cost, agentTotal = cost, recipientTotal = cost;
  for (const row of db.prepare('SELECT cost, agent_id, recipient_id FROM used').iterate()) {
    if (!id(row.agent_id) || !id(row.recipient_id)) fail('SIGNER_HISTORY_MISSING', 503);
    const reserved = atomic(row.cost);
    walletTotal += reserved;
    if (row.agent_id === p.agentId) agentTotal += reserved;
    if (row.recipient_id === recipient) recipientTotal += reserved;
  }
  if (walletTotal > maximum(db, 'WALLET', 'local')) fail('WALLET_TOTAL_LIMIT');
  if (agentTotal > maximum(db, 'AGENT', p.agentId)) fail('AGENT_TOTAL_LIMIT');
  if (recipientTotal > maximum(db, 'RECIPIENT', recipient)) fail('RECIPIENT_TOTAL_LIMIT');
  atomicWrite(db, () => {
    const result = db.prepare(`INSERT INTO used(request_id,payment_id,nonce,digest,cost,policy_id,reserved_at,agent_id,recipient_id)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(p.requestId, p.paymentId, p.nonce, digest, cost.toString(), p.policyId, now, p.agentId, recipient);
    if (result.changes !== 1) fail('SIGNER_RESERVATION_FAILED', 503);
  });
}
