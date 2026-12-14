# ATARA

[Development status, product decisions and roadmap (FR)](docs/DEVELOPMENT_STATUS.md)

**A financial trust layer for AI agents and the people who own the money.**

ATARA lets a person delegate *limited* spending power to an AI agent or an application without handing over their keys or unlimited access to their funds. The owner sets the rules; the infrastructure enforces them, not a prompt.

> **Status: research prototype, local simulation only.**
> No real funds move. No wallet key is used to sign payments. Payments are simulated.
> This code has **not** been independently audited. Do not use it with real assets.
> There is no hosted service, no card, and no fiat on/off-ramp in this repository.

## Why

AI agents can now research, build and book things, but letting them pay is risky. An agent should never need the owner's main private key, recovery phrase, full balance or identity. And if an agent is compromised, manipulated or hit by prompt injection, it must not be able to go beyond what it was actually allowed to do.

ATARA's answer is a permission layer between the owner and the agent:

- **Permissions** scoped to one agent.
- **Budgets** (total and per period) and a **per-transaction cap**.
- **Allowlisted recipients**: payments to anyone else are refused.
- **Expiry**: an authorization stops working after its end date.
- **Human approval** above a threshold the owner chooses.
- **Revocation** at any time; a revoked agent token is rejected.
- **Bring your own wallet (BYOW)**: the owner keeps their existing wallet. ATARA is not meant to be "yet another wallet".
- **Sign-In with Ethereum (SIWE, EIP-4361)** to prove control of a wallet address without any transfer.
- **Replay and double-spend protection** on the request side (idempotency keys, unique request IDs).

## BlindPay — the first product

ATARA is the trust layer; **BlindPay** is the first application built on it. BlindPay lets an owner give an AI agent or app a limited, programmable payment capability — for example a monthly budget, a per-payment cap, a list of approved API providers, a 30-day lifetime and mandatory confirmation above a threshold — while the agent never sees the owner's main key.

Privacy is a design goal: an agent should only learn what it needs to complete its task. What is actually protected, and by whom, is still being designed and is not claimed here.

## What is in this repository

| Path | What it is |
| --- | --- |
| [`experiments/atara-mvp`](experiments/atara-mvp) | **ATARA Lab** — local web app + REST API. Wallet sign-in (EIP-1193 + SIWE), owner-scoped agents, budgets, caps, allowlists, expiry, human approval, revocation. Payments are simulated and always return `txHash: null`. UI in French. |
| [`packages/`](packages), [`apps/local-gateway`](apps/local-gateway) | **Core prototype** (TypeScript): strict request validation, immutable per-agent permissions, atomic shared ceilings (agent / recipient / wallet), conservative reservation of amount + max fees, human confirmation bound to the full request, token auth stored as hashes, Unix-socket-only local API, refusal to retry when a payment outcome is unknown. The production gateway deliberately refuses payments (`ROLLBACK_PROTECTION_UNAVAILABLE`) until a qualified anti-rollback witness exists. |
| [`experiments/offline-monero`](experiments/offline-monero) | Fully **fake, offline** Monero-style payment chain: separate signer process, experimental freshness authority. No wallet, no network, no real signature. |
| [`experiments/phase0-base-sepolia`](experiments/phase0-base-sepolia) | Isolated **testnet-only** spike with the MetaMask Delegation Framework (ERC-4337 smart account) on a local Anvil chain and read-only Base Sepolia checks. Uses a worthless mock token locally. |
| [`security-audit/`](security-audit) | Adversarial regression scripts replayed by `npm run test:adversarial`. Internal checks, **not** an independent audit. |
| [`docs/`](docs) | Architecture, threat model, local API, encryption plan, stagenet plan (mostly in French). |

## Run it locally

### ATARA Lab (web app)

Requires Node.js 22+.

```sh
cd experiments/atara-mvp
npm install
npm run check   # syntax check + tests
npm start       # http://127.0.0.1:4173
```

Connect an injected EVM wallet (MetaMask, Rabby, …) and sign the SIWE message — this signature is neither a payment nor a delegation. Without a wallet, the terminal prints a local demo code. Then create an agent with a fake budget, copy its one-time token, and call the agent API:

```sh
curl -X POST http://127.0.0.1:4173/v1/payments \
  -H "Authorization: Bearer <AGENT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"recipient":"0x1111111111111111111111111111111111111111","amount":"2","idempotencyKey":"op-0001"}'
```

Responses: `200` accepted (logged locally, not executed), `202` waiting for human approval, `403` refused, `401` after revocation or expiry.

### Core prototype

Requires Linux or macOS and Node.js 24.22.1 (see `.nvmrc`).

```sh
npm ci --ignore-scripts
npm run check              # typecheck + test suite
npm run demo               # simulated permission → refusal → owner approval → payment → replay refused
npm run demo:offline       # fake offline payment chain
npm run test:adversarial   # adversarial regression scripts
```

### Testnet delegation spike

See [`experiments/phase0-base-sepolia/README.md`](experiments/phase0-base-sepolia/README.md). Requires Foundry for the local Anvil test. Use disposable testnet keys only.

## Known limitations

- Everything is simulated; no real payment rail is connected.
- The SQLite ledger is **not encrypted at rest**; use fake data only.
- File permissions do not protect against software running under the same OS account, or root. An agent given a shell with the owner's rights can bypass the owner/agent separation; that setup is outside the security model.
- No qualified hardware anti-rollback root: restoring an old copy of the state is detected only in simulation, which is why the production gateway refuses payments.
- No independent security audit. **No real funds before an independent security audit adapted to the scope.**
- No privacy guarantee is claimed.

See [`SECURITY.md`](SECURITY.md) and [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md).

## License

No license has been chosen yet; all rights are reserved by the authors until one is added. Please open an issue if you would like to use or contribute to this code.
