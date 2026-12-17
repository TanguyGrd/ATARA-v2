# Counter-audit — PRs #9–#12 (BYOW / SIWE / ATARA Lab / MetaMask Delegation spike)

**Scope.** First independent security pass over the code merged since the strategic pivot:
PR #9 (offline Monero experiment, out of scope here — reviewed separately if requested),
PR #10 (`experiments/phase0-base-sepolia` — MetaMask Delegation Framework on Anvil/Base Sepolia),
PR #11 (`experiments/atara-mvp` — ATARA Lab web app / BlindPay prototype),
PR #12 (wallet-agnostic SIWE login layered onto PR #11).

**Method.** Read every line of the new auth/authorization code paths, re-derived the threat
model independently (did not take the repo's own docs at face value), ran the project's own
automated test suite, and wrote one new adversarial PoC for a gap the existing suite does not
cover. Everything below states explicitly whether it was *verified by execution* or *verified
by reading code only* (the latter only where execution wasn't practical in this environment —
see "Not verified").

**Verdict: GO-CONDITIONAL.** The new code keeps the same fail-closed, no-overclaiming discipline
as the core payment engine. One real (but low-severity, cheaply-fixed) availability bug found and
reproduced. No authorization-bypass, cross-owner leak, or double-spend found in what was
reachable in this environment.

---

## 1. SIWE login (`experiments/atara-mvp/wallet-auth.mjs`, `server.mjs`)

Verified by execution: ran the shipped suite (`npm run check` in `experiments/atara-mvp`) —
5/5 tests pass, including the two that matter most for this layer:

- *"EIP-4361 wallet login: signed challenge, replay rejection, different signer rejection"*
- *"BYOW: EOA wallet A and wallet B cannot see, approve, or revoke each other's agents"*

Independent code review confirms why these hold, not just that the tests say so:

- **Nonce is single-use and deleted before signature verification even runs**
  (`wallet-auth.mjs`, `verify()`): a reused or guessed nonce fails regardless of whether a valid
  signature is later supplied. Correctly fail-closed, even at the cost of burning a nonce on a
  transient client error — the right trade-off for an auth primitive.
- **Domain/chain binding**: the SIWE message binds `host` (restricted by regex to
  `localhost`/`127.0.0.1`/`[::1]`) and `chainId` into the signed message, so a challenge issued
  for one host/chain cannot be redeemed against another.
- **Owner scoping (IDOR check)**: every owner-authenticated route (`/api/dashboard`,
  `/api/agents`, `/revoke`, `/approve|reject`) filters by `agentOwner(a) === owner.ownerId`,
  where `ownerId` is derived from the verified wallet address (`"wallet:" + address.toLowerCase()`)
  or `"local:demo"` for the legacy code-login path. Legacy agents (no `ownerId`) default to
  `"local:demo"` and are therefore never visible to a wallet-authenticated session — I tried to
  construct a path where a second wallet could see or revoke a first wallet's agent and could
  not; the shipped test covers the same property and passes.
- **Budget/overspend accounting**: `/v1/payments` sums `committed (accepted) + pending + new
  amount` against `agent.budgetUnits` *at creation time*, so two concurrently-pending
  human-approval-required requests can't jointly exceed budget; the shipped
  *"Parallel agent requests never exceed cumulative authorized amount"* test exercises this and
  passes. Because the whole server is single-process and `writeTransaction()` serializes all
  state mutations through one promise queue with no `await` inside the mutating callback, there
  is no interleaving window — this is an appropriate, explicitly-scoped simplification for a
  declared single-user local demo, not a gap against its own threat model.
- **Idempotency**: `/v1/payments` fingerprints `(recipient, amount)` per `idempotencyKey` and
  rejects key reuse with different parameters (`idempotency_conflict`) rather than silently
  overwriting — consistent with the core ledger's anti-double-payment discipline.
- **No stored-XSS vector found**: `public/app.js` contains no `innerHTML`/`insertAdjacentHTML`/
  `outerHTML` usage; owner-supplied fields (agent name, recipient) are also owner-authenticated
  input, not attacker-controlled across a trust boundary.
- **Honesty of claims in responses**: every state-changing response explicitly marks
  `simulated: true`, `enforcement: "server_only_demo"` / `"SERVER_ONLY"`,
  `onChainPermissionGranted: false`, `fundsTransferred: false` — the API cannot be mistaken for a
  real payment rail by anything consuming it, which closes off an entire class of "accidentally
  shipped as if it were real" risk.

### Finding CA3-01 — unauthenticated DoS of SIWE login via global challenge-slot exhaustion (Low)

`createWalletChallenges()` caps pending challenges at `CHALLENGE_LIMIT = 1000` in **one shared
map with no per-IP or per-address accounting**. Verified by execution
(`security-audit/counter-audit-pr9-12/adversarial/01-wallet-challenge-flood-dos.mjs`): 1000 cheap,
unauthenticated `POST /api/auth/wallet/challenge` requests for throwaway addresses fill every
slot; the next request — including a legitimate owner's real login — is refused with
`429 challenge_limit` until slots expire (5 minutes) or the queue is drained, and an attacker can
simply keep refilling it indefinitely.

```
Attacker filled 1000 of 1000 challenge slots (global map, no per-IP limit)
Legitimate user's login attempt status: 429 { error: 'challenge_limit', message: 'Trop de signatures en attente.' }
*** DoS CONFIRMED: legitimate SIWE login locked out by an unauthenticated flood ***
```

**Severity:** low today — the app is explicitly a loopback-only, single-user local demo
(`server.mjs` refuses to bind non-local without `ATARA_ALLOW_NONLOCAL=true`), so this requires
an attacker who can already reach the loopback port. It is exactly the kind of control that
needs to be fixed *before* any non-loopback or multi-user deployment, which `WALLET_ARCHITECTURE.md`
itself lists as a future step.

**Fix suggestion:** key the challenge map (or at least a request counter) by source IP and/or by
`address`, with a much lower per-key ceiling, independent of the global 1000 cap; reject early
instead of letting one anonymous caller exhaust the whole structure.

---

## 2. MetaMask Delegation Framework spike (`experiments/phase0-base-sepolia`)

**Not verified by execution** — Foundry (`anvil`/`forge`) is not installed in this environment
and installing a full toolchain plus running a local EVM chain for a secondary, explicitly
non-production rail experiment was judged out of proportion for this pass. The verdict below is
from reading `src/local-test.ts` and the contracts/config around it, not from running it.

What the test code actually asserts (read in full) matches what the README claims, and the
adversarial cases it encodes are the right ones for this primitive:

- Cumulative-cap enforcement: spend 2 of a 10-unit delegation, then assert a 9-unit follow-up
  **reverts on-chain** (`mustRevert`, not just a thrown JS error — the helper explicitly
  distinguishes an `ExecutionRevertedError` from an RPC/transport failure and fails the test on
  the latter).
- Forbidden destination, untrusted redeemer, and an `approve()`-based escape-route attempt against
  the same ERC-20 all assert the same on-chain revert.
- Unauthorized revocation attempt by a non-owner reverts; the real revocation is driven through
  an **owner-signed ERC-4337 `UserOperation`** via a locally deployed `EntryPoint` (no Anvil
  impersonation), and — correctly — the test does not trust `receipt.status` alone (a known
  ERC-4337 footgun: `handleOps` can mine successfully even when the inner operation reverts) but
  parses the `UserOperationEvent` and asserts `success === true` for the right `sender`.
- The script hard-refuses to run against anything but `http:` + `127.0.0.1`/`localhost`/`[::1]`,
  and separately asserts the RPC self-identifies as Anvil, before touching anything.

The README's own limitations section is accurate to what the code can currently prove: a real
Base Sepolia signed transaction, Privy as the human signer, and a concurrent-delegation/
revocation-race test are explicitly listed as **not yet done**, not quietly implied. I have no
further finding here beyond: get this test actually executed in CI with Foundry (it already is,
per the README's cited run IDs — I did not independently re-pull those CI logs this round) and
keep "concurrent delegations / revocation race" on the list, since that is exactly the class of
bug the core engine's own CA-02 counter-audit found in an earlier round.

---

## 3. What I did not re-litigate this round

- The core `packages/agent-payment-security` engine (witness, ledger, Docker isolation) is
  unchanged by PRs #9–#12 and was already counter-audited through PR #7/#8; I did not re-run that
  suite here.
- PR #9 (offline Monero experiment) was not reviewed in this pass — flag if you want it covered
  next.
- No live Base Sepolia, stagenet, or non-loopback network activity of any kind was attempted or
  needed for this round.

## Summary

| Area | Verified by | Result |
|---|---|---|
| SIWE login / nonce replay | execution (shipped suite) | Pass |
| Cross-wallet (owner) isolation | execution (shipped suite) | Pass |
| Budget/overspend under concurrent pending requests | execution (shipped suite) | Pass |
| Idempotency conflict handling | code review | Consistent with core ledger discipline |
| Stored-XSS in web client | code review (no unsafe DOM sinks) | No vector found |
| Wallet-challenge flood → login DoS | execution (new PoC, CA3-01) | **Reproduced — low severity, fix suggested** |
| MetaMask delegation caps/revocation (Anvil) | code review only (no Foundry here) | Logic matches claims; not independently executed this round |

No merges performed. No production or `main` branch touched directly. No real keys, stagenet, or
mainnet activity of any kind.
