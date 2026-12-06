# Adversarial regression scripts

This folder contains proof-of-concept attack scripts written during internal, AI-assisted security reviews of the local payment core. They are **not** an independent security audit and must not be read as one.

They are replayed by:

```sh
npm run test:adversarial
```

| Script | What it checks |
| --- | --- |
| `adversarial/01-self-approval-bypass.ts` | Negative control: an agent running under the owner's OS account with owner tooling can self-approve. This configuration is outside the security model. |
| `adversarial/02-cross-process-duplicate-race.ts` | Identical-request race across processes: one reservation, the rest rejected as duplicates. |
| `adversarial/03-multi-policy-aggregate-overspend.ts` | Per-agent ceiling holds across several permissions. |
| `adversarial/04-double-approve-robustness.ts` | Duplicate approval returns a clean error. |
| `adversarial/05-privacy-raw-storage-dump.ts` | Expected residual: the SQLite store is still plaintext. |
| `counter-audit-pr3/adversarial/06-…` | Shared recipient ceiling across distinct agents. |
| `counter-audit-pr3/adversarial/07-…` | Backup/restore of the ledger is detected as financial-state divergence (simulation witness only). |
| `counter-audit-pr3/adversarial/08-…` | Owner routes are not reachable over HTTP. |
| `counter-audit-pr3/adversarial/09-…` | Concurrent approvals: one success, the rest rejected. |
| `counter-audit-pr5/adversarial/10-…` | Production rejects a no-op rollback witness. |
| `counter-audit-pr5/adversarial/11-…` | Wallet-level ceiling still holds when recipients are misattributed. |
