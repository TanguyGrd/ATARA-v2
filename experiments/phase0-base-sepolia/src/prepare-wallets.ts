/**
 * Generate three strictly disposable Base Sepolia test-only EOAs.
 * RUN ONLY on your own local device. Never reuse the keys for valuable assets.
 *
 * Writes keys to a local, git-ignored .env file, NEVER prints private keys.
 * Does not connect to any chain, transact, or modify GitHub secrets.
 */
import { strict as assert } from 'node:assert'
import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const file = resolve(process.cwd(), '.env')
assert.ok(!existsSync(file), '.env already exists: refusing to overwrite disposable wallet keys')

const ownerKey = generatePrivateKey()
const executorKey = generatePrivateKey()
const recipientKey = generatePrivateKey()
const owner = privateKeyToAccount(ownerKey)
const executor = privateKeyToAccount(executorKey)
const recipient = privateKeyToAccount(recipientKey)
assert.ok(
  new Set([owner.address.toLowerCase(), executor.address.toLowerCase(), recipient.address.toLowerCase()]).size === 3,
  'Wallet addresses must be distinct',
)

const env = [
  '# ATARA disposable TESTNET keys only. Never fund with real assets. Never upload this file.',
  '# Do not use Codespaces or other shared/cloud workspaces to generate or store keys.',
  'BASE_SEPOLIA_RPC_URL=https://sepolia.base.org',
  'BUNDLER_RPC_URL=',
  'PAYMASTER_RPC_URL=',
  'TEST_OWNER_PRIVATE_KEY=' + ownerKey,
  'TEST_EXECUTOR_PRIVATE_KEY=' + executorKey,
  'TEST_RECIPIENT_PRIVATE_KEY=' + recipientKey,
  'TEST_ALLOWED_RECIPIENT=' + recipient.address,
  'TEST_USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  'RUN_TESTNET_TX=false',
  '',
].join('\n')

// flag 'wx': O_EXCL prevents overwriting an existing file; 0600 on POSIX.
// Windows permissions differ; keep the PC account and disk secure.
writeFileSync(file, env, { encoding: 'utf8', flag: 'wx', mode: 0o600 })

console.log('Local .env written (private keys intentionally NOT shown):')
console.log('Owner public address:', owner.address)
console.log('Executor public address:', executor.address)
console.log('Recipient public address:', recipient.address)
console.log('NOTE: Smart account address is different from owner EOA address.')
console.log('No network call; no ETH/USDC acquired; no transactions sent.')
console.log('KEEP the .env file private and off GitHub, chat, screenshots, and cloud sharing.')
