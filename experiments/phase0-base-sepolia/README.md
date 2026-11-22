# ATARA — Phase 0: MetaMask Delegation Framework on Base Sepolia

**Status (22 Nov 2026): LOCAL ANVIL EVM SECURITY TESTS + OWNER-SIGNED ERC-4337 REVOCATION PASSING. Public Base Sepolia read-only preflight PASSING. No public Base Sepolia signed transaction or Privy integration yet.**

This directory holds a **local Anvil contract test and a separate Base Sepolia testnet-only spike**. The spike deliberately uses **10 test USDC** (not the later product example of 100) so faucet funding is practical. The same cumulative-cap mechanism is being exercised. It does not change the existing ATARA V1 wallet, V2 security engine or existing pull requests. It is not a wallet, an API, an app, or a commercial prototype.

## Safety

- Local Anvil tests run on loopback only. The separate public script allows only Base Sepolia (chain ID `84532`), using throwaway testnet-only EOA keys.
- NEVER commit secrets, paste them into ChatGPT, reuse live-wallet keys, or run this against real assets.
- `RUN_TESTNET_TX=true` is required before any transaction is broadcast.
- The first test uses temporary **local EOA test signers**, **not Privy**. Privy-assisted human signing is phase 0B and remains unverified.
- ATARA does not write or deploy a new permission/enforcer contract. The local experiment uses a minimal worthless ERC-20 mock solely for test funding; actual permission enforcers come from MetaMask.
- The redeemer/executor has spending power up to the signed on-chain restrictions. This is a meaningful risk even for test funds.
- Do not promote this prototype to mainnet; it has not been independently reviewed.

## Dependencies

Local test: Node 22+, Foundry (Anvil and Forge), `@metamask/smart-accounts-kit@2.0.0` and `viem`. Public Base Sepolia script additionally requires an EIP-4337 bundler and optionally a paymaster.


## Local Anvil EVM integration test (PASSING)

Run a fully local, **isolated** chain. This uses **actual deployed MetaMask Delegation Framework contracts**, but a **worthless mock ERC-20**, not Circle USDC. No RPC fork and no private/public-chain traffic. Ephemeral keys are generated in memory; none are saved.

Dependencies: Node 22+, Foundry (`anvil` and `forge`).

From this directory:

```bash
npm install
forge build --root contracts
anvil --host 127.0.0.1 --port 8545 --chain-id 84532 --gas-limit 100000000
# In another terminal, from the same project directory:
npm run typecheck
npm run test:anvil
```

The test is fail-closed if the RPC is not running Anvil on loopback with chain ID 84532.

What **local on-chain EVM tests** verify:
- Real Hybrid smart-account deployment and a delegation signed by an ephemeral local owner.
- Authorized transfer of 2 mock USDC from a 10 mock USDC delegation.
- **EVM-level** refusal of cumulative overspend (2+9), forbidden recipient, untrusted redeemer, and ERC-20 `approve` escape route.
- Unauthorized third-party cannot disable delegation.
- `disableDelegation` executes through an **owner-signed ERC-4337 UserOperation**, submitted to a locally deployed EntryPoint without impersonation; `UserOperationEvent.success=true` is asserted, and subsequent redemption is rejected.

**Crucial limitation:** This proves an owner-signed **local** ERC-4337 revocation, not a live Base Sepolia transaction or Privy web UX. Production signing, sponsorship, nonce handling, and user-operated revocation remain to be proven on public testnet.

CI runs the same local experiment without secrets. GitHub Actions runs `45006848296` and `45006983238` (22 Nov 2026) completed successfully, including signed ERC-4337 execution, event checks and read-only Base Sepolia preflight. This evidence applies **only to this local run**, not the Base Sepolia network.

## Setup (local; never commit secrets)

See [TESTNET_RUNBOOK.md](./TESTNET_RUNBOOK.md) for the French step-by-step process and which human actions are required.

```bash
cd experiments/phase0-base-sepolia
npm install
npm run check
npm run preflight:base-sepolia   # read-only, no keys or transactions
npm run prepare:wallets         # only on your own PC; writes local ignored .env
# Review .env and configure the Base Sepolia RPC / bundler; keep keys private.
# RUN_TESTNET_TX=false by default. Only after test funding + explicit review:
npm run phase0
```

Required environment variables are listed in `.env.example`. You need:

1. Base Sepolia RPC endpoint and a Base Sepolia bundler endpoint.
2. A disposable human-owner EOA private key and a **different** disposable executor EOA key, for **testnet only**.
3. Testnet ETH to pay for executor transaction gas and bundler user operations (or a properly configured paymaster).
4. The canonical Circle Base Sepolia test USDC contract: `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (https://www.circle.com/blog/a-practical-guide-to-building-with-circle-gateway). The script rejects other token addresses.
5. A test recipient address. Only ONE recipient is supported in this first spike.

The smart account must be deployed **before** delegation redemption. The script deploys it if needed. It then stops if the smart account holds less than **12 test USDC**, to ensure a failed 2+9 spend is attributable to the delegation limit rather than insufficient token balance. If the account is empty, the script prints its address after deployment: fund it with testnet tokens, then rerun using the same throwaway keys.

## Planned evidence / acceptance

- Authorized 2 test USDC: **real transaction hash and successful receipt**.
- Overspend 9 after spending 2 against a total allowance of 10: **revert in `eth_call`**.
- Wrong destination: **revert in `eth_call`**.
- Disable delegation: **real owner user operation**.
- After disable: **revert in `eth_call`**.

A reverted `eth_call` produces **no transaction hash**; never report it as a mined reverted transaction. The test must fail on inconclusive RPC errors.

**The Base Sepolia signed-transaction acceptance criteria above remain unmet.** Passing local owner-signed ERC-4337 tests and public **read-only** preflight does not establish the public payment/revocation flow.

## Remaining validation

- SDK TypeScript compilation, signed local ERC-4337 tests, public Base Sepolia read-only RPC and USDC contract preflight: PASS on GitHub CI (22 Nov 2026). Recheck after SDK changes.
- Replace the throwaway local owner with an explicit user-approved **Privy web signer**, with no developer-controlled key for the human.
- Independently inspect the actual enforcer behavior and user-operation receipts.
- Test multiple concurrent delegations and the revocation race.
- Recheck Base Sepolia test USDC authenticity, faucet and bundler economics.
- For production: legal classification, third-party audit, threat model and strict key controls.

Documentation:
- https://docs.metamask.io/smart-accounts-kit/
- https://docs.metamask.io/smart-accounts-kit/reference/delegation/caveats/
- https://github.com/MetaMask/smart-accounts-kit/blob/main/skills/smart-accounts-kit/workflows/create-delegation.md
- https://github.com/MetaMask/smart-accounts-kit/blob/main/skills/smart-accounts-kit/workflows/redeem-delegation-eoa.md

## Not in scope

No mobile, no MCP, no cross-provider payments, no KYC/KYB, no real USDC, no fiat, no application UI, no production server, no user records. Never infer the three ATARA pillars are fully implemented from this narrow test.
