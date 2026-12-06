import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { authorize } from './engine.ts';
import { PaymentError, fail, id, parsePayment, parsePolicy, time } from '../../protocol/src/index.ts';
import type { PaymentRequest, Policy } from '../../protocol/src/index.ts';
import { equalHash, hash, paymentDigest, privateDirectory, privateFile, tokenHash } from '../../privacy-infrastructure/src/index.ts';

export type PaymentState = 'reserved' | 'completed' | 'unknown';
export type Receipt = { requestId: string; status: PaymentState; mode: 'simulation'; reference: string | null };
type PolicyRow = { document: string; revoked: number };

// Owner-side administration and gateway state share this durable store. Only
// pay/status are exposed to agents. Filesystem access is an OWNER capability.
export class PaymentStore {
  #db: DatabaseSync;
  readonly directory: string;
  constructor(directory: string) {
    this.directory = privateDirectory(directory);
    const file = join(this.directory, 'payments.sqlite');
    privateFile(file);
    this.#db = new DatabaseSync(file, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec(`
        PRAGMA busy_timeout=3000;
        PRAGMA journal_mode=DELETE;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
        INSERT OR IGNORE INTO metadata VALUES ('schema_version','1'),('last_clock','0');
        CREATE TABLE IF NOT EXISTS credentials (agent_id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))) STRICT;
        CREATE TABLE IF NOT EXISTS policies (id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES credentials(agent_id), document TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))) STRICT;
        CREATE TABLE IF NOT EXISTS approvals (digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS payments (
          request_id TEXT PRIMARY KEY, payment_id TEXT UNIQUE NOT NULL, nonce_hash TEXT UNIQUE NOT NULL,
          agent_id TEXT NOT NULL REFERENCES credentials(agent_id), policy_id TEXT NOT NULL REFERENCES policies(id),
          digest TEXT NOT NULL, cost TEXT NOT NULL, reserved_at INTEGER NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('reserved','completed','unknown')), reference TEXT
        ) STRICT;
        CREATE INDEX IF NOT EXISTS payments_policy ON payments(policy_id, reserved_at);
      `);
      const version = this.#db.prepare("SELECT value FROM metadata WHERE key='schema_version'").get();
      if (version?.value !== '1') fail('UNSUPPORTED_STATE_VERSION', 503);
    } catch (error) { this.#db.close(); throw error; }
  }
  close(): void { this.#db.close(); }

  #transaction<T>(fn: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }

  // Advance trusted time even on an expected rejection, so a clock rollback
  // cannot reactivate an expired policy after it was observed to be expired.
  #atTime<T>(now: number, fn: () => T): T {
    let denied: PaymentError | undefined;
    const result = this.#transaction(() => {
      const row = this.#db.prepare("SELECT value FROM metadata WHERE key='last_clock'").get();
      if (!time(now) || !row || now < Number(row.value)) fail('CLOCK_REGRESSION', 503);
      this.#db.prepare("UPDATE metadata SET value=? WHERE key='last_clock'").run(String(now));
      try { return fn(); }
      catch (error) {
        if (!(error instanceof PaymentError)) throw error;
        denied = error;
        return undefined;
      }
    });
    if (denied) throw denied;
    return result as T;
  }

  registerAgent(agentId: string, token: string): void {
    if (!id(agentId)) fail('INVALID_AGENT', 400);
    this.#db.prepare('INSERT INTO credentials(agent_id,digest) VALUES (?,?)').run(agentId, tokenHash(token));
  }
  revokeAgent(agentId: string): void {
    if (!id(agentId)) fail('INVALID_AGENT', 400);
    const result = this.#db.prepare('UPDATE credentials SET revoked=1 WHERE agent_id=?').run(agentId);
    if (result.changes !== 1) fail('AGENT_NOT_FOUND', 404);
  }
  authenticate(token: string): string {
    const digest = tokenHash(token);
    const row = this.#db.prepare('SELECT agent_id,digest,revoked FROM credentials WHERE digest=?').get(digest);
    if (!row || row.revoked !== 0 || !equalHash(digest, String(row.digest))) fail('UNAUTHENTICATED', 401);
    return String(row.agent_id);
  }
  installPolicy(value: unknown): void {
    const p = parsePolicy(value);
    // INSERT only: changing/reusing a policy id must never reset its budget.
    this.#db.prepare('INSERT INTO policies(id,agent_id,document) VALUES (?,?,?)').run(p.id, p.agentId, JSON.stringify(p));
  }
  revokePolicy(policyId: string): void {
    const result = this.#db.prepare('UPDATE policies SET revoked=1 WHERE id=?').run(policyId);
    if (result.changes !== 1) fail('POLICY_NOT_FOUND', 404);
  }
  #policy(policyId: string): { policy: Policy; revoked: boolean } {
    const row = this.#db.prepare('SELECT document,revoked FROM policies WHERE id=?').get(policyId) as PolicyRow | undefined;
    if (!row) fail('POLICY_NOT_FOUND', 403);
    return { policy: parsePolicy(JSON.parse(row.document)), revoked: row.revoked !== 0 };
  }
  #usage(policyId: string, now: number): { spentTotal: bigint; spentDay: bigint } {
    const day = Math.floor(now / 86_400_000);
    let spentTotal = 0n, spentDay = 0n;
    for (const row of this.#db.prepare('SELECT cost,reserved_at FROM payments WHERE policy_id=?').iterate(policyId)) {
      const cost = BigInt(String(row.cost));
      spentTotal += cost;
      if (Math.floor(Number(row.reserved_at) / 86_400_000) === day) spentDay += cost;
    }
    return { spentTotal, spentDay };
  }
  #duplicate(p: PaymentRequest): void {
    const existing = this.#db.prepare('SELECT 1 FROM payments WHERE request_id=? OR payment_id=? OR nonce_hash=?').get(p.requestId,p.paymentId,hash(p.nonce));
    if (existing) fail('DUPLICATE_PAYMENT', 409);
  }

  // OWNER operation: exact digest must be reviewed outside the agent channel.
  approve(value: unknown, reviewedDigest: string, now: number): void {
    const p = parsePayment(value);
    const digest = paymentDigest(p);
    if (!equalHash(digest, reviewedDigest)) fail('APPROVAL_DIGEST_MISMATCH');
    this.#atTime(now, () => {
      this.#duplicate(p);
      const { policy, revoked } = this.#policy(p.policyId);
      const agent = this.#db.prepare('SELECT revoked FROM credentials WHERE agent_id=?').get(p.agentId);
      if (!agent || agent.revoked !== 0) fail('AGENT_REVOKED');
      authorize(p,policy,{ now, revoked, approved: true, ...this.#usage(policy.id,now) });
      this.#db.prepare('INSERT INTO approvals(digest,expires_at) VALUES (?,?)').run(digest,Math.min(p.expiresAt,policy.expiresAt));
    });
  }

  reserve(token: string, value: unknown, now: number): PaymentRequest {
    const p = parsePayment(value);
    return this.#atTime(now, () => {
      const agentId = this.authenticate(token);
      if (p.agentId !== agentId) fail('AGENT_BINDING_MISMATCH');
      this.#duplicate(p);
      const { policy, revoked } = this.#policy(p.policyId);
      const digest = paymentDigest(p);
      const approval = this.#db.prepare('SELECT expires_at FROM approvals WHERE digest=?').get(digest);
      authorize(p,policy,{ now, revoked, approved: !!approval && Number(approval.expires_at) > now, ...this.#usage(policy.id,now) });
      this.#db.prepare("INSERT INTO payments(request_id,payment_id,nonce_hash,agent_id,policy_id,digest,cost,reserved_at,status) VALUES (?,?,?,?,?,?,?,?,'reserved')")
        .run(p.requestId,p.paymentId,hash(p.nonce),p.agentId,p.policyId,digest,(BigInt(p.amountAtomic)+BigInt(p.maxFeeAtomic)).toString(),now);
      this.#db.prepare('DELETE FROM approvals WHERE digest=?').run(digest);
      return p;
    });
  }
  complete(requestId: string, reference: string): void {
    if (reference !== `mock:${requestId}`) fail('INVALID_ADAPTER_RESULT', 503);
    const result = this.#db.prepare("UPDATE payments SET status='completed',reference=? WHERE request_id=? AND status='reserved'").run(reference,requestId);
    if (result.changes !== 1) fail('INVALID_PAYMENT_STATE', 503);
  }
  markUnknown(requestId: string): void {
    this.#db.prepare("UPDATE payments SET status='unknown' WHERE request_id=? AND status='reserved'").run(requestId);
  }
  status(token: string, requestId: string): Receipt {
    const agentId = this.authenticate(token);
    const row = this.#db.prepare('SELECT request_id,status,reference FROM payments WHERE request_id=? AND agent_id=?').get(requestId,agentId);
    if (!row) fail('PAYMENT_NOT_FOUND', 404);
    return { requestId: String(row.request_id), status: row.status as PaymentState, reference: row.reference as string | null, mode: 'simulation' };
  }
}
