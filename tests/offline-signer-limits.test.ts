import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Checkpoint } from '../packages/agent-payment-security/src/witness.ts';
import { GuardedDomain } from '../experiments/offline-monero/domain.ts';
import { FakeMoneroWalletRpcAdapter } from '../experiments/offline-monero/adapter/index.ts';
import { FreshnessClient } from '../experiments/offline-monero/freshness/index.ts';
import { OfflineSigner, SIGNER_SCHEMA, makeGrant } from '../experiments/offline-monero/signer.ts';
import { code, NOW, payment, policy, temp } from './support/fixtures.ts';
import { installSignerLimits } from '../experiments/offline-monero/signer-limits.ts';

const gateway = { walletId: 'offline-gateway-0001', sequence: '0', digest: '0'.repeat(64) };
const ids = ['policy-test', 'policy-second', 'policy-third'];
const agents = ['agent-test', 'agent-test', 'agent-other'];
const aliases = ['mock:merchant', 'mock:alias', 'mock:other'];

// Test double for the transport only. The signer, queue, SQLite and snapshots are real.
// The existing offline-signer suite uses the separate socket-based authority.
function authority(initial: Checkpoint) {
  let tip = initial;
  const client = new FreshnessClient({ socketPath: 'unused', key: randomBytes(32), walletId: tip.walletId });
  const receipt = () => ({ checkpoint: tip, nonce: '', requestId: '', challenge: '', mac: '' });
  client.verify = async cp => { assert.deepEqual(cp, tip); return receipt(); };
  client.advance = async (before, next) => {
    assert.deepEqual(before, tip);
    assert.equal(BigInt(next.sequence), BigInt(tip.sequence) + 1n);
    tip = next;
    return receipt();
  };
  return client;
}

function fixture(t: TestContext, caps: { wallet?: string; agent?: string; recipient?: string; legacy?: boolean } = {}) {
  const root = temp(), dir = join(root, 'signer');
  const owner = generateKeyPairSync('ed25519'), proof = generateKeyPairSync('ed25519');
  const config = {
    gatewayKey: randomBytes(32), gatewayFreshness: authority(gateway), now: () => NOW,
    ownerPublicKey: String(owner.publicKey.export({ type: 'spki', format: 'pem' })),
    proofPrivateKey: String(proof.privateKey.export({ type: 'pkcs8', format: 'pem' })),
  };
  const adapter = new FakeMoneroWalletRpcAdapter({ feeAtomic: '5' });
  GuardedDomain.initialize(dir, 'offline-signer-0001', SIGNER_SCHEMA);
  const initial = new GuardedDomain(dir, [], config.gatewayFreshness);
  const limits = {
    wallet: caps.wallet ?? '9000',
    agents: [{ id: 'agent-test', limit: caps.agent ?? '9000' }, { id: 'agent-other', limit: '9000' }],
    recipients: [
      { id: 'recipient-one', aliases: aliases.slice(0, 2), limit: caps.recipient ?? '9000' },
      { id: 'recipient-two', aliases: [aliases[2]!], limit: '9000' },
    ],
  };
  for (const [i, id] of ids.entries()) {
    const p = policy({ id, agentId: agents[i]!, recipients: aliases });
    initial.db.prepare('INSERT INTO ownerpolicies(id,document) VALUES(?,?)').run(id, JSON.stringify(p));
  }
  if (!caps.legacy) installSignerLimits(initial.db, limits);
  const client = authority(initial.snapshot());
  initial.close();
  let domain = new GuardedDomain(dir, [], client);
  let signer = new OfflineSigner(domain, config);
  function restart() {
    signer.close();
    domain.close();
    domain = new GuardedDomain(dir, [], client);
    signer = new OfflineSigner(domain, config);
  }
  t.after(() => {
    signer.close(); domain.close(); adapter.close(); client.close(); config.gatewayFreshness.close();
    rmSync(root, { recursive: true, force: true });
  });
  function grant(i: number, recipient = aliases[i]!, amountAtomic = '600') {
    const request = payment({ policyId: ids[i]!, agentId: agents[i]!, recipient, amountAtomic });
    return makeGrant(adapter.prepare(request), gateway, null, config.gatewayKey, NOW);
  }
  return { grant, restart, limits, gatewayClient: config.gatewayFreshness,
    get signer() { return signer; }, get domain() { return domain; } };
}

test('wallet cap includes maximum fees across agents, even with concurrent grants', async t => {
  const f = fixture(t, { wallet: '1399' });
  const attempts = await Promise.allSettled([f.signer.sign(f.grant(0)), f.signer.sign(f.grant(2))]);
  assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1);
  assert(attempts.some(x => x.status === 'rejected' && code('WALLET_TOTAL_LIMIT')(x.reason)));
  assert.equal(f.domain.db.prepare('SELECT count(*) AS n FROM used').get()?.n, 1);
});

test('a second policy cannot restore agent allowance after revocation and restart', async t => {
  const f = fixture(t, { agent: '1399' });
  await f.signer.sign(f.grant(0));
  await f.domain.run(() => f.domain.db.prepare('UPDATE ownerpolicies SET revoked=1 WHERE id=?').run(ids[0]!));
  f.restart();
  await assert.rejects(f.signer.sign(f.grant(1, 'mock:other')), code('AGENT_TOTAL_LIMIT'));
});

test('owner-bound aliases share a recipient cap across agents while unrelated recipients remain available', async t => {
  const f = fixture(t, { recipient: '1399' });
  await f.signer.sign(f.grant(0));
  await assert.rejects(f.signer.sign(f.grant(2, 'mock:alias')), code('RECIPIENT_TOTAL_LIMIT'));
  await f.signer.sign(f.grant(2));
});

test('exact boundary succeeds, one unit over fails, replay stays blocked on reopen', async t => {
  const f = fixture(t, { wallet: '1400' });
  const first = f.grant(0);
  await f.signer.sign(first);
  await assert.rejects(f.signer.sign(f.grant(2, 'mock:other', '601')), code('WALLET_TOTAL_LIMIT'));
  await f.signer.sign(f.grant(2));
  f.restart();
  await assert.rejects(f.signer.sign(first), code('SIGNER_INTENT_ALREADY_USED'));
  await assert.rejects(f.signer.sign(f.grant(1)), code('WALLET_TOTAL_LIMIT'));
  assert.deepEqual(f.domain.db.prepare('SELECT cost FROM used').all().map(row => row.cost), ['700', '700']);
});

test('one atomic unit still matters above Number.MAX_SAFE_INTEGER', async t => {
  const f = fixture(t, { legacy: true });
  const limit = '9007199254740992';
  const bigPolicy = policy({ maxPerPaymentAtomic: limit, maxTotalAtomic: limit,
    maxDailyAtomic: limit, humanApprovalAboveAtomic: limit });
  await f.domain.run(() => {
    f.domain.db.prepare('UPDATE ownerpolicies SET document=? WHERE id=?').run(JSON.stringify(bigPolicy), bigPolicy.id);
    installSignerLimits(f.domain.db, {
      wallet: limit,
      agents: f.limits.agents.map(row => ({ ...row, limit })),
      recipients: f.limits.recipients.map(row => ({ ...row, limit })),
    });
  });
  await f.signer.sign(f.grant(0, 'mock:merchant', '9007199254740192'));
  await assert.rejects(f.signer.sign(f.grant(2, 'mock:other', '601')), code('WALLET_TOTAL_LIMIT'));
  await f.signer.sign(f.grant(2));
});

test('a missing owner binding or zero cap fails closed without consuming the request', async t => {
  const f = fixture(t, { legacy: true, recipient: '0' });
  const grant = f.grant(0);
  await assert.rejects(f.signer.sign(grant), code('SIGNER_LIMITS_REQUIRED'));
  await f.domain.run(() => installSignerLimits(f.domain.db, {
    ...f.limits, agents: f.limits.agents.slice(0, 1), recipients: f.limits.recipients.slice(0, 1),
  }));
  await assert.rejects(f.signer.sign(grant), code('RECIPIENT_TOTAL_LIMIT'));
  await assert.rejects(f.signer.sign(f.grant(0, 'mock:other')), code('RECIPIENT_LIMIT_REQUIRED'));
  await assert.rejects(f.signer.sign(f.grant(2, 'mock:merchant')), code('AGENT_LIMIT_REQUIRED'));
  await assert.rejects(f.domain.run(() => installSignerLimits(f.domain.db, f.limits)), code('SIGNER_LIMITS_ALREADY_INSTALLED'));
  assert.equal(f.domain.db.prepare('SELECT count(*) AS n FROM used').get()?.n, 0);
});

test('an interrupted insert cannot partially consume the budget or the replay identifiers', async t => {
  const f = fixture(t, { wallet: '700' });
  const grant = f.grant(0);
  await f.domain.run(() => f.domain.db.exec(`CREATE TRIGGER interrupted AFTER INSERT ON used
    BEGIN SELECT RAISE(FAIL, 'interrupted'); END`));
  await assert.rejects(f.signer.sign(grant), /interrupted/);
  assert.equal(f.domain.db.prepare('SELECT count(*) AS n FROM used').get()?.n, 0);
  await f.domain.run(() => f.domain.db.exec('DROP TRIGGER interrupted'));
  await f.signer.sign(grant);
  await f.domain.verify();
});

test('lost final verification leaves the entire wallet reservation consumed across restart', async t => {
  const f = fixture(t, { wallet: '700' });
  const grant = f.grant(0), verify = f.gatewayClient.verify.bind(f.gatewayClient);
  let checks = 0;
  f.gatewayClient.verify = async cp => {
    if (++checks === 2) throw new Error('lost final response');
    return verify(cp);
  };
  await assert.rejects(f.signer.sign(grant), /lost final response/);
  f.restart();
  await assert.rejects(f.signer.sign(grant), code('SIGNER_INTENT_ALREADY_USED'));
  await assert.rejects(f.signer.sign(f.grant(2)), code('WALLET_TOTAL_LIMIT'));
});

test('migration requires every original intent and retains revoked usage, aliases and replay checks', async t => {
  const f = fixture(t, { legacy: true, recipient: '1400' });
  const first = f.grant(0), second = f.grant(1);
  await f.domain.run(() => {
    const insert = f.domain.db.prepare('INSERT INTO used VALUES(?,?,?,?,?,?,?)');
    for (const { prepared } of [first, second]) {
      const p = prepared.request;
      insert.run(p.requestId, p.paymentId, p.nonce, prepared.intentDigest, '700', p.policyId, NOW);
    }
    f.domain.db.prepare('UPDATE ownerpolicies SET revoked=1 WHERE id=?').run(ids[0]!);
  });
  const migrate = (...history: typeof first.prepared[]) =>
    f.domain.run(() => installSignerLimits(f.domain.db, f.limits, history));
  await assert.rejects(migrate(first.prepared), code('SIGNER_HISTORY_MISSING'));
  await assert.rejects(migrate(first.prepared, f.grant(1).prepared), code('SIGNER_HISTORY_MISMATCH'));
  await assert.rejects(migrate(first.prepared, first.prepared), code('SIGNER_HISTORY_MISMATCH'));
  assert.equal(f.domain.db.prepare('PRAGMA table_info(used)').all().length, 7);
  assert.equal(f.domain.db.prepare('SELECT count(*) AS n FROM used').get()?.n, 2);
  await assert.rejects(f.signer.sign(f.grant(2)), code('SIGNER_LIMITS_REQUIRED'));
  await migrate(first.prepared, second.prepared);
  f.restart();
  await assert.rejects(f.signer.sign(first), code('SIGNER_INTENT_ALREADY_USED'));
  await assert.rejects(f.signer.sign(f.grant(2, 'mock:alias')), code('RECIPIENT_TOTAL_LIMIT'));
  await f.signer.sign(f.grant(2));
  await f.domain.verify();
});
