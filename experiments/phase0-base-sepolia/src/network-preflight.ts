/**
 * Read-only public Base Sepolia preflight.
 * No wallets, no private keys, no bundler sends and no transaction broadcasts.
 * The exact RPC URL is NEVER logged because provider URLs may contain credentials.
 */
import { strict as assert } from 'node:assert'
import { createPublicClient, defineChain, erc20Abi, getAddress, http } from 'viem'

const rpcUrl = process.env.BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org'
const parsed = new URL(rpcUrl)
assert.ok(
  parsed.protocol === 'https:' || ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname),
  'Only HTTPS public RPC or loopback RPC permitted',
)
const chain = defineChain({
  id: 84532,
  name: 'Base Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
  testnet: true,
})
const token = getAddress('0x036CbD53842c5426634e7929541eC2318f3dCF7e')
const client = createPublicClient({ chain, transport: http(rpcUrl, { timeout: 20_000 }) })

async function main() {
  const id = await client.getChainId()
  assert.equal(id, 84532, 'ABORT: RPC is not Base Sepolia')
  const bytecode = await client.getBytecode({ address: token })
  assert.ok(bytecode && bytecode.length > 10, 'Circle USDC testnet contract not deployed')
  const [symbol, decimals, block] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }),
    client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
    client.getBlockNumber(),
  ])
  assert.equal(symbol, 'USDC', 'Unexpected test token symbol')
  assert.equal(decimals, 6, 'Unexpected test USDC decimals')
  console.log(JSON.stringify({
    mode: 'read-only; no signatures or transactions',
    chain: 'Base Sepolia',
    chainId: id,
    currentBlock: block.toString(),
    testToken: token,
    symbol,
    decimals,
    status: 'PASS',
    bundlerVerified: false,
    privyVerified: false,
    delegationTransactionVerified: false,
  }, null, 2))
}
main().catch((error) => {
  console.error('Base Sepolia read-only preflight FAIL:', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
