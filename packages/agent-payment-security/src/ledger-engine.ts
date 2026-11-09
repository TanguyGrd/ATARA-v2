import '../../../scripts/runtime-guard.mjs';
import { createHash, randomUUID } from 'node:crypto';
import type { Checkpoint, WitnessPort } from './witness.ts';
import { resolveWitnessSession } from './witness.ts';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { authorize } from './engine.ts';
import { PaymentError, fail, id, parsePayment, parsePolicy, time, atomic, mockRecipient } from '../../protocol/src/index.ts';
import type { PaymentRequest, Policy } from '../../protocol/src/index.ts';
import { equalHash, hash, paymentDigest, privateDirectory, privateFile, tokenHash } from '../../privacy-infrastructure/src/index.ts';

export type PaymentState = 'reserved' | 'completed' | 'unknown';
export type Receipt = { requestId: string; status: PaymentState; mode: 'simulation'; reference: string | null };
type PolicyRow = { document: string; revoked: number };

// Owner-side administration and gateway state share this durable store. Only
// pay/status are exposed to agents. Filesystem access is an OWNER capability.
export abstract class LedgerEngine {
  #db: DatabaseSync;
  #witness: WitnessPort | undefined;
  readonly directory: string;
  protected constructor(directory: string, witnessSession?: object) {
    const witness=witnessSession === undefined ? undefined : resolveWitnessSession(witnessSession);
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
        CREATE TABLE IF NOT EXISTS agent_limits (agent_id TEXT PRIMARY KEY REFERENCES credentials(agent_id), max_total TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS approvals (digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS payments (
          request_id TEXT PRIMARY KEY, payment_id TEXT UNIQUE NOT NULL, nonce_hash TEXT UNIQUE NOT NULL,
          agent_id TEXT NOT NULL REFERENCES credentials(agent_id), policy_id TEXT NOT NULL REFERENCES policies(id),
          digest TEXT NOT NULL, cost TEXT NOT NULL, reserved_at INTEGER NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('reserved','completed','unknown')), reference TEXT
        ) STRICT;
        CREATE INDEX IF NOT EXISTS payments_agent ON payments(agent_id);
        CREATE INDEX IF NOT EXISTS payments_policy ON payments(policy_id, reserved_at);
      `);
      const version = this.#db.prepare("SELECT value FROM metadata WHERE key='schema_version'").get();
      if (!['1','2','3','4'].includes(String(version?.value))) fail('UNSUPPORTED_STATE_VERSION', 503);
      this.#transaction(() => {
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS wallet_limits (singleton INTEGER PRIMARY KEY CHECK(singleton=1), max_total TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))) STRICT;
          CREATE TABLE IF NOT EXISTS recipients (id TEXT PRIMARY KEY, max_total TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))) STRICT;
          CREATE TABLE IF NOT EXISTS recipient_aliases (alias TEXT PRIMARY KEY, recipient_id TEXT NOT NULL REFERENCES recipients(id)) STRICT;
        `);
        if (!this.#db.prepare("PRAGMA table_info(payments)").all().some(c => c.name === 'recipient_id')) {
          // Historical rows have no trustworthy recipient attribution. Preserve
          // them as NULL and freeze payment execution until controlled reconciliation.
          this.#db.exec('ALTER TABLE payments ADD COLUMN recipient_id TEXT REFERENCES recipients(id)');
        }
        this.#db.exec('CREATE INDEX IF NOT EXISTS payments_recipient ON payments(recipient_id)');
        this.#db.prepare("INSERT OR IGNORE INTO metadata VALUES ('wallet_id',?)").run(randomUUID());
        this.#db.exec(`CREATE TABLE IF NOT EXISTS usage_totals (
          scope TEXT NOT NULL, subject TEXT NOT NULL, period TEXT NOT NULL, cost TEXT NOT NULL,
          PRIMARY KEY(scope,subject,period)) STRICT;`);
        // Upgrade only, never silently rebuild a current ledger's missing or
        // corrupt counters. Existing root bindings must be reconciled separately.
        if (version?.value !== '4') {
          this.#db.exec('DELETE FROM usage_totals');
          for (const [key,total] of this.#exactTotals()) {
            const [scope,subject,period] = JSON.parse(key) as [string,string,string];
            this.#db.prepare('INSERT INTO usage_totals VALUES (?,?,?,?)').run(scope,subject,period,total.toString());
          }
        }
        this.#db.exec("INSERT OR IGNORE INTO metadata VALUES ('witness_sequence','0'); UPDATE metadata SET value='4' WHERE key='schema_version'");
      });
      this.#witness = witness;
    } catch (error) { this.#db.close(); throw error; }
  }
  close(): void { this.#db.close(); this.#witness?.close(); }

  #checkpoint(): Checkpoint {
    // Standard SHA-256 integrity fingerprint, not encryption or an independent
    // rollback witness. Explicit ordering detects partial/table-only restores.
    const digest = createHash('sha256').update('atara-financial-state-v4\n');
    const scans = [
      "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name",
      "SELECT key,value FROM metadata WHERE key != 'witness_sequence' ORDER BY key",
      'SELECT * FROM credentials ORDER BY agent_id', 'SELECT * FROM agent_limits ORDER BY agent_id',
      'SELECT * FROM policies ORDER BY id', 'SELECT * FROM wallet_limits ORDER BY singleton',
      'SELECT * FROM recipients ORDER BY id', 'SELECT * FROM recipient_aliases ORDER BY alias',
      'SELECT * FROM usage_totals ORDER BY scope,subject,period',
      'SELECT * FROM approvals ORDER BY digest', 'SELECT * FROM payments ORDER BY request_id',
    ];
    for (const query of scans) {
      digest.update(query+'\n');
      for (const row of this.#db.prepare(query).iterate()) digest.update(JSON.stringify(row)+'\n');
    }
    return { walletId: String(this.#db.prepare("SELECT value FROM metadata WHERE key='wallet_id'").get()!.value),
      sequence: String(this.#db.prepare("SELECT value FROM metadata WHERE key='witness_sequence'").get()!.value), digest: digest.digest('hex') };
  }
  // Explicitly simulation-only enrollment. No hardware/OS/remote authority has
  // been qualified; no CLI, HTTP route or environment toggle can enable it.
  enrollSimulationWitness(): void {
    if (!this.#witness) fail('ROLLBACK_PROTECTION_UNAVAILABLE', 503);
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const tip = this.#checkpoint();
      if (tip.sequence !== '0' || this.#db.prepare('SELECT 1 FROM payments LIMIT 1').get()) fail('WITNESS_ENROLLMENT_FORBIDDEN', 503);
      this.#witness.enroll(tip);
      this.#db.exec('COMMIT');
    } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }
  rollbackStatus(): { paymentsEnabled: false; witness: 'unavailable' | 'simulation-only'; walletId: string } {
    return { paymentsEnabled: false, witness: this.#witness ? 'simulation-only' : 'unavailable', walletId: this.#checkpoint().walletId };
  }
  assertPaymentExecution(): void { this.#requireWitness(); }
  #requireWitness(): void {
    if (!this.#witness) fail('ROLLBACK_PROTECTION_UNAVAILABLE', 503);
  }

  #transaction<T>(fn: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const before = this.#witness ? this.#checkpoint() : undefined;
      if (before) this.#witness!.verify(before);
      const result = fn();
      if (before) {
        const after = this.#checkpoint();
        if (after.digest !== before.digest) {
          after.sequence = (BigInt(before.sequence)+1n).toString();
          this.#db.prepare("UPDATE metadata SET value=? WHERE key='witness_sequence'").run(after.sequence);
          // Write-ahead independent authority: a crash before SQLite COMMIT
          // leaves a mismatch and BLOCKS. Never rewind or auto-enroll a witness.
          this.#witness!.advance(before,after);
        }
      }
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
      this.#db.exec('SAVEPOINT financial_decision');
      try { const result=fn(); this.#db.exec('RELEASE financial_decision'); return result; }
      catch (error) {
        if (!(error instanceof PaymentError)) throw error;
        this.#db.exec('ROLLBACK TO financial_decision; RELEASE financial_decision');
        denied = error;
        return undefined;
      }
    });
    if (denied) throw denied;
    return result as T;
  }

  registerAgent(agentId: string, token: string): void {
    if (!id(agentId)) fail('INVALID_AGENT', 400);
    this.#transaction(() => { this.#db.prepare('INSERT INTO credentials(agent_id,digest) VALUES (?,?)').run(agentId, tokenHash(token)); });
  }
  // Owner-only lifetime ceiling. No limit installed means no spending, including
  // migrated v1 credentials. Lowering it never deletes historical reservations.
  setAgentLimit(agentId: string, maxTotalAtomic: string): void {
    if (!id(agentId)) fail('INVALID_AGENT', 400);
    const limit = atomic(maxTotalAtomic, true);
    this.#transaction(() => {
      if (!this.#db.prepare('SELECT 1 FROM credentials WHERE agent_id=?').get(agentId)) fail('AGENT_NOT_FOUND', 404);
      this.#db.prepare('INSERT INTO agent_limits(agent_id,max_total) VALUES (?,?) ON CONFLICT(agent_id) DO UPDATE SET max_total=excluded.max_total').run(agentId, limit.toString());
    });
  }
  setWalletLimit(maxTotalAtomic: string): void {
    const limit = atomic(maxTotalAtomic, true).toString();
    this.#transaction(() => { this.#db.prepare('INSERT INTO wallet_limits(singleton,max_total) VALUES (1,?) ON CONFLICT(singleton) DO UPDATE SET max_total=excluded.max_total').run(limit); });
  }
  revokeWallet(): void {
    this.#transaction(() => { this.#db.prepare('UPDATE wallet_limits SET revoked=1 WHERE singleton=1').run(); });
  }
  setRecipientLimit(recipientId: string, maxTotalAtomic: string): void {
    if (!id(recipientId)) fail('INVALID_RECIPIENT_ID', 400);
    const limit = atomic(maxTotalAtomic, true).toString();
    this.#transaction(() => { this.#db.prepare('INSERT INTO recipients(id,max_total) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET max_total=excluded.max_total').run(recipientId,limit); });
  }
  bindRecipientAlias(alias: string, recipientId: string): void {
    if (!mockRecipient(alias) || !id(recipientId)) fail('INVALID_RECIPIENT_ALIAS', 400);
    this.#transaction(() => {
      if (!this.#db.prepare('SELECT 1 FROM recipients WHERE id=?').get(recipientId)) fail('RECIPIENT_NOT_FOUND', 404);
      if (this.#db.prepare('SELECT 1 FROM recipient_aliases WHERE alias=?').get(alias)) fail('RECIPIENT_ALIAS_IMMUTABLE', 409);
      this.#db.prepare('INSERT INTO recipient_aliases(alias,recipient_id) VALUES (?,?)').run(alias,recipientId);
    });
  }
  revokeRecipient(recipientId: string): void {
    this.#transaction(() => {
      const result = this.#db.prepare('UPDATE recipients SET revoked=1 WHERE id=?').run(recipientId);
      if (result.changes !== 1) fail('RECIPIENT_NOT_FOUND', 404);
    });
  }
  #total(scope: string, subject = '', period = ''): bigint {
    const row=this.#db.prepare('SELECT cost FROM usage_totals WHERE scope=? AND subject=? AND period=?').get(scope,subject,period);
    if (!row) return 0n;
    if (!/^(0|[1-9][0-9]*)$/.test(String(row.cost))) fail('ACCOUNTING_CACHE_INVALID',503);
    return BigInt(String(row.cost));
  }
  #exactTotals(): Map<string,bigint> {
    const totals=new Map<string,bigint>();
    const add=(scope:string,subject:string,period:string,cost:bigint)=>{
      const key=JSON.stringify([scope,subject,period]);totals.set(key,(totals.get(key)??0n)+cost);
    };
    for(const row of this.#db.prepare('SELECT agent_id,policy_id,recipient_id,cost,reserved_at FROM payments').iterate()) {
      const cost=atomic(String(row.cost));
      if(!time(Number(row.reserved_at))) fail('INVALID_ACCOUNTING_HISTORY',503);
      add('wallet','','',cost);add('agent',String(row.agent_id),'',cost);add('policy',String(row.policy_id),'',cost);
      add('day',String(row.policy_id),String(Math.floor(Number(row.reserved_at)/86_400_000)),cost);
      if(row.recipient_id!==null) add('recipient',String(row.recipient_id),'',cost);
    }
    return totals;
  }
  // Exact, read-only reconciliation. No repair/reset command and no assertion
  // of freshness: an old but internally consistent DB still needs a real root.
  verifyAccounting(): { consistent: true; entries: number } {
    return this.#transaction(()=>{
      const exact=this.#exactTotals();
      const stored=this.#db.prepare('SELECT scope,subject,period,cost FROM usage_totals').all();
      if(exact.size!==stored.length) fail('ACCOUNTING_RECONCILIATION_REQUIRED',503);
      for(const row of stored) {
        const key=JSON.stringify([row.scope,row.subject,row.period]);
        if(exact.get(key)?.toString()!==row.cost) fail('ACCOUNTING_RECONCILIATION_REQUIRED',503);
      }
      return { consistent:true, entries:stored.length };
    });
  }
  #account(p: PaymentRequest, recipientId: string, now: number): void {
    const cost=BigInt(p.amountAtomic)+BigInt(p.maxFeeAtomic);
    const keys=[['wallet','',''],['agent',p.agentId,''],['policy',p.policyId,''],['day',p.policyId,String(Math.floor(now/86_400_000))],['recipient',recipientId,'']] as const;
    for(const [scope,subject,period] of keys) {
      const total=this.#total(scope,subject,period)+cost;
      this.#db.prepare('INSERT INTO usage_totals VALUES (?,?,?,?) ON CONFLICT(scope,subject,period) DO UPDATE SET cost=excluded.cost').run(scope,subject,period,total.toString());
    }
  }
  #sharedBudgets(p: PaymentRequest): string {
    if (this.#db.prepare('SELECT 1 FROM payments WHERE recipient_id IS NULL LIMIT 1').get()) fail('LEGACY_ACCOUNTING_RECONCILIATION_REQUIRED', 503);
    const wallet = this.#db.prepare('SELECT max_total,revoked FROM wallet_limits WHERE singleton=1').get();
    if (!wallet) fail('WALLET_LIMIT_REQUIRED');
    if (wallet.revoked !== 0) fail('WALLET_REVOKED');
    const cost = BigInt(p.amountAtomic)+BigInt(p.maxFeeAtomic);
    if (this.#total('wallet')+cost > BigInt(String(wallet.max_total))) fail('WALLET_TOTAL_LIMIT');
    const recipient = this.#db.prepare('SELECT r.id,r.max_total,r.revoked FROM recipient_aliases a JOIN recipients r ON r.id=a.recipient_id WHERE a.alias=?').get(p.recipient);
    if (!recipient) fail('RECIPIENT_LIMIT_REQUIRED');
    if (recipient.revoked !== 0) fail('RECIPIENT_REVOKED');
    const recipientId = String(recipient.id);
    if (this.#total('recipient',recipientId)+cost > BigInt(String(recipient.max_total))) fail('RECIPIENT_TOTAL_LIMIT');
    return recipientId;
  }
  walletExposure(): { stateAssurance: 'unverified' | 'simulation-only'; walletId: string; globalLimit: bigint | null; revoked: boolean; reservedAndSpent: bigint; unattributed: bigint; agents: { agentId: string; limit: bigint | null; revoked: boolean; reservedAndSpent: bigint }[]; recipients: { recipientId: string; limit: bigint; revoked: boolean; reservedAndSpent: bigint }[] } {
    return this.#transaction(() => {
      const wallet = this.#db.prepare('SELECT max_total,revoked FROM wallet_limits WHERE singleton=1').get();
      return {
        stateAssurance: this.#witness ? 'simulation-only' : 'unverified',
        walletId: String(this.#db.prepare("SELECT value FROM metadata WHERE key='wallet_id'").get()!.value),
        globalLimit: wallet ? BigInt(String(wallet.max_total)) : null, revoked: wallet?.revoked === 1,
        reservedAndSpent: this.#total('wallet'), unattributed: this.#unattributed(),
        agents: this.#db.prepare('SELECT c.agent_id,c.revoked,l.max_total FROM credentials c LEFT JOIN agent_limits l USING(agent_id) ORDER BY c.agent_id').all().map(row => ({
          agentId: String(row.agent_id), limit: row.max_total === null ? null : BigInt(String(row.max_total)), revoked: row.revoked === 1, reservedAndSpent: this.#agentSpent(String(row.agent_id)),
        })),
        recipients: this.#db.prepare('SELECT id,max_total,revoked FROM recipients ORDER BY id').all().map(row => ({
          recipientId: String(row.id), limit: BigInt(String(row.max_total)), revoked: row.revoked === 1,
          reservedAndSpent: this.#total('recipient',String(row.id)),
        })),
      };
    });
  }
  #unattributed(): bigint {
    let sum=0n;for(const row of this.#db.prepare('SELECT cost FROM payments WHERE recipient_id IS NULL').iterate())sum+=BigInt(String(row.cost));return sum;
  }
  #agentSpent(agentId: string): bigint { return this.#total('agent',agentId); }
  #agentBudget(p: PaymentRequest): void {
    const row = this.#db.prepare('SELECT max_total FROM agent_limits WHERE agent_id=?').get(p.agentId);
    if (!row) fail('AGENT_LIMIT_REQUIRED');
    if (this.#agentSpent(p.agentId) + BigInt(p.amountAtomic) + BigInt(p.maxFeeAtomic) > BigInt(String(row.max_total))) fail('AGENT_TOTAL_LIMIT');
  }
  totalExposure(agentId: string, now = Date.now()): { maxPossible: bigint; spentTotal: bigint; globalLimit: bigint | null; reservedAndSpent: bigint } {
    if (!id(agentId) || !time(now)) fail('INVALID_EXPOSURE_QUERY', 400);
    return this.#transaction(() => {
      const agent = this.#db.prepare('SELECT revoked FROM credentials WHERE agent_id=?').get(agentId);
      if (!agent) fail('AGENT_NOT_FOUND', 404);
      let maxPossible = 0n, spentTotal = 0n;
      if (agent.revoked === 0) {
        for (const row of this.#db.prepare('SELECT id,document FROM policies WHERE agent_id=? AND revoked=0').iterate(agentId)) {
          const p = parsePolicy(JSON.parse(String(row.document)));
          if (p.startsAt <= now && now < p.expiresAt) {
            maxPossible += BigInt(p.maxTotalAtomic);
            spentTotal += this.#usage(String(row.id), now).spentTotal;
          }
        }
      }
      const limit = this.#db.prepare('SELECT max_total FROM agent_limits WHERE agent_id=?').get(agentId);
      return { maxPossible, spentTotal, globalLimit: limit ? BigInt(String(limit.max_total)) : null, reservedAndSpent: this.#agentSpent(agentId) };
    });
  }
  revokeAgent(agentId: string): void {
    if (!id(agentId)) fail('INVALID_AGENT', 400);
    this.#transaction(() => {
      const result = this.#db.prepare('UPDATE credentials SET revoked=1 WHERE agent_id=?').run(agentId);
      if (result.changes !== 1) fail('AGENT_NOT_FOUND', 404);
    });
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
    this.#transaction(() => { this.#db.prepare('INSERT INTO policies(id,agent_id,document) VALUES (?,?,?)').run(p.id, p.agentId, JSON.stringify(p)); });
  }
  revokePolicy(policyId: string): void {
    this.#transaction(() => {
      const result = this.#db.prepare('UPDATE policies SET revoked=1 WHERE id=?').run(policyId);
      if (result.changes !== 1) fail('POLICY_NOT_FOUND', 404);
    });
  }
  #policy(policyId: string): { policy: Policy; revoked: boolean } {
    const row = this.#db.prepare('SELECT document,revoked FROM policies WHERE id=?').get(policyId) as PolicyRow | undefined;
    if (!row) fail('POLICY_NOT_FOUND', 403);
    return { policy: parsePolicy(JSON.parse(row.document)), revoked: row.revoked !== 0 };
  }
  #usage(policyId: string, now: number): { spentTotal: bigint; spentDay: bigint } {
    return {spentTotal:this.#total('policy',policyId),spentDay:this.#total('day',policyId,String(Math.floor(now/86_400_000)))};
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
      this.#agentBudget(p);
      this.#sharedBudgets(p);
      this.#requireWitness();
      // Under BEGIN IMMEDIATE, duplicate handling is race-free and does not
      // mask unrelated SQLite errors (disk full, corruption, locking, etc.).
      const result = this.#db.prepare('INSERT INTO approvals(digest,expires_at) VALUES (?,?) ON CONFLICT(digest) DO NOTHING').run(digest,Math.min(p.expiresAt,policy.expiresAt));
      if (result.changes !== 1) fail('APPROVAL_ALREADY_PENDING', 409);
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
      this.#agentBudget(p);
      const recipientId = this.#sharedBudgets(p);
      this.#requireWitness();
      this.#db.prepare("INSERT INTO payments(request_id,payment_id,nonce_hash,agent_id,policy_id,digest,cost,reserved_at,recipient_id,status) VALUES (?,?,?,?,?,?,?,?,?,'reserved')")
        .run(p.requestId,p.paymentId,hash(p.nonce),p.agentId,p.policyId,digest,(BigInt(p.amountAtomic)+BigInt(p.maxFeeAtomic)).toString(),now,recipientId);
      this.#account(p,recipientId,now);
      this.#db.prepare('DELETE FROM approvals WHERE digest=?').run(digest);
      return p;
    });
  }
  complete(requestId: string, reference: string): void {
    if (reference !== `mock:${requestId}`) fail('INVALID_ADAPTER_RESULT', 503);
    this.#transaction(() => {
      this.#requireWitness();
      const result = this.#db.prepare("UPDATE payments SET status='completed',reference=? WHERE request_id=? AND status='reserved'").run(reference,requestId);
      if (result.changes !== 1) fail('INVALID_PAYMENT_STATE', 503);
    });
  }
  markUnknown(requestId: string): void {
    this.#transaction(() => {
      this.#requireWitness();
      this.#db.prepare("UPDATE payments SET status='unknown' WHERE request_id=? AND status='reserved'").run(requestId);
    });
  }
  status(token: string, requestId: string): Receipt {
    const agentId = this.authenticate(token);
    const row = this.#db.prepare('SELECT request_id,status,reference FROM payments WHERE request_id=? AND agent_id=?').get(requestId,agentId);
    if (!row) fail('PAYMENT_NOT_FOUND', 404);
    return { requestId: String(row.request_id), status: row.status as PaymentState, reference: row.reference as string | null, mode: 'simulation' };
  }
}
