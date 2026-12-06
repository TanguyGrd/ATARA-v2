/**
 * ATARA LOCAL on-chain security smoke test.
 *
 * Runs ONLY against an Anvil node on loopback (127.0.0.1 / localhost), chain 84532.
 * Deploys the real MetaMask Delegation Framework and a valueless MOCKUSD ERC20
 * into the local chain. All keys are generated in memory for this run.
 *
 * This test checks actual EVM contract restrictions, not only TypeScript policy.
 * It does NOT prove Privy integration or mainnet security.
 * The owner-signed revocation is exercised using a local ERC-4337 EntryPoint.
 */
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  createDelegation,
  createExecution,
  CaveatType,
  ExecutionMode,
  Implementation,
  ScopeType,
  toMetaMaskSmartAccount,
} from '@metamask/smart-accounts-kit'
import { DelegationManager } from '@metamask/smart-accounts-kit/contracts'
import { deploySmartAccountsEnvironment } from '@metamask/smart-accounts-kit/utils'
import {
  BaseError,
  ExecutionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  parseEther,
  parseEventLogs,
  parseUnits,
  toHex,
  type Address,
  type Hex,
  type Abi,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { toPackedUserOperation } from 'viem/account-abstraction'

const url = process.env.ANVIL_RPC_URL ?? 'http://127.0.0.1:8545'
const parsed = new URL(url)
assert.equal(parsed.protocol, 'http:', 'Local experiment refuses HTTPS/public RPC')
assert.ok(
  ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname),
  'LOCAL ONLY: refuse remote blockchain RPC URL',
)

const chain = defineChain({
  id: 84532,
  name: 'Anvil isolated ATARA local test',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [url] } },
  testnet: true,
})

const publicClient = createPublicClient({ chain, transport: http(url, { timeout: 120_000 }) })
const deployer = privateKeyToAccount(generatePrivateKey())
const owner = privateKeyToAccount(generatePrivateKey())
const executor = privateKeyToAccount(generatePrivateKey())
const attacker = privateKeyToAccount(generatePrivateKey())
const recipient = privateKeyToAccount(generatePrivateKey()).address

async function localRpc(method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  assert.ok(response.ok, 'Anvil RPC HTTP error')
  const body = await response.json() as { result?: unknown; error?: { message: string } }
  if (body.error) throw new Error('Anvil RPC: ' + body.error.message)
  return body.result
}

async function fundLocal(address: Address) {
  await localRpc('anvil_setBalance', [address, toHex(parseEther('500'))])
}

async function receiptOk(hash: Hex, label: string) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 })
  assert.equal(receipt.status, 'success', label + ' reverted')
  return receipt
}

async function mustRevert(label: string, to: Address, data: Hex, caller: Address) {
  try {
    await publicClient.call({ account: caller, to, data, gas: 20_000_000n })
  } catch (error) {
    // Only actual EVM reverts count; transport failures must fail the test.
    const reverted = error instanceof BaseError
      ? error.walk((cause) => cause instanceof ExecutionRevertedError)
      : undefined
    assert.ok(reverted, label + ': got RPC/other error, not an EVM revert: ' + String(error))
    console.log('PASS (EVM revert): ' + label)
    return
  }
  assert.fail('NOT ENFORCED: ' + label)
}

async function main() {
  assert.equal(await publicClient.getChainId(), 84532, 'Wrong Anvil chain ID')
  const network = await localRpc('web3_clientVersion', [])
  assert.ok(String(network).toLowerCase().includes('anvil'), 'RPC must be Anvil, not a live Base Sepolia node')
  console.log('Confirmed isolated Anvil 84532 (no testnet/mainnet transactions)')

  for (const account of [deployer, owner, executor, attacker]) await fundLocal(account.address)
  const deployerWallet = createWalletClient({ account: deployer, chain, transport: http(url) })
  const executorWallet = createWalletClient({ account: executor, chain, transport: http(url) })

  // Deploy real upstream delegation contracts in the local EVM.
  const environment = await deploySmartAccountsEnvironment(deployerWallet, publicClient, chain)
  const manager = getAddress(environment.DelegationManager)
  assert.ok(await publicClient.getBytecode({ address: manager }), 'Local DelegationManager missing')
  console.log('Deployed real MetaMask DelegationManager:', manager)

  const smartAccount = await toMetaMaskSmartAccount({
    client: publicClient,
    implementation: Implementation.Hybrid,
    environment,
    deployParams: [owner.address, [], [], []],
    deploySalt: '0x',
    signer: { account: owner },
  })
  const { factory, factoryData } = await smartAccount.getFactoryArgs()
  const deployedHash = await deployerWallet.sendTransaction({ to: factory, data: factoryData })
  await receiptOk(deployedHash, 'Smart account deploy')
  assert.ok(await smartAccount.isDeployed(), 'Smart account is not deployed')

  // Forge artifact contains a locally compiled fake ERC20, never Circle USDC.
  const artifactPath = fileURLToPath(new URL('../contracts/out/MockUSDCLocal.sol/MockUSDCLocal.json', import.meta.url))
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8')) as {
    abi: Abi
    bytecode: { object: Hex }
  }
  const tokenHash = await deployerWallet.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode.object,
  })
  const tokenReceipt = await receiptOk(tokenHash, 'Mock ERC20 deploy')
  assert.ok(tokenReceipt.contractAddress, 'Missing mock token address')
  const token = getAddress(tokenReceipt.contractAddress)
  const mint = await deployerWallet.writeContract({
    address: token,
    abi: artifact.abi,
    functionName: 'mint',
    args: [smartAccount.address, parseUnits('12', 6)],
  })
  await receiptOk(mint, 'Mock ERC20 mint')
  assert.equal(await publicClient.readContract({
    address: token, abi: erc20Abi, functionName: 'balanceOf', args: [smartAccount.address],
  }), parseUnits('12', 6), 'Mock balance is not 12')

  const now = (await publicClient.getBlock()).timestamp
  const delegation = createDelegation({
    from: smartAccount.address,
    to: executor.address,
    environment,
    scope: {
      type: ScopeType.Erc20TransferAmount,
      tokenAddress: token,
      maxAmount: parseUnits('10', 6),
    },
    caveats: [
      { type: CaveatType.AllowedTargets, targets: [token] },
      { type: CaveatType.AllowedMethods, selectors: ['transfer(address,uint256)'] },
      { type: CaveatType.AllowedCalldata, startIndex: 4,
        value: encodeAbiParameters([{ name: 'recipient', type: 'address' }], [recipient]) },
      { type: CaveatType.Timestamp, afterThreshold: Number(now) - 30, beforeThreshold: Number(now) + 3600 },
      { type: CaveatType.Redeemer, redeemers: [executor.address] },
      { type: CaveatType.ValueLte, maxValue: 0n },
    ],
  })
  const signedDelegation = {
    ...delegation,
    signature: await smartAccount.signDelegation({ delegation }),
  }

  function redeem(to: Address, amount: bigint): Hex {
    const callData = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [to, amount],
    })
    return DelegationManager.encode.redeemDelegations({
      delegations: [[signedDelegation]],
      modes: [ExecutionMode.SingleDefault],
      executions: [[createExecution({ target: token, callData })]],
    })
  }

  const successful = await executorWallet.sendTransaction({
    to: manager,
    data: redeem(recipient, parseUnits('2', 6)),
    gas: 15_000_000n,
  })
  await receiptOk(successful, 'Authorized 2 mock USDC transfer')
  assert.equal(await publicClient.readContract({
    address: token, abi: erc20Abi, functionName: 'balanceOf', args: [recipient],
  }), parseUnits('2', 6), 'Recipient should receive exactly 2')
  console.log('PASS: authorized 2 mock USDC transfer:', successful)

  // 2 already sent, 9 more exceeds signed 10; balance still >= 9.
  await mustRevert('cumulative cap 2+9 > 10', manager, redeem(recipient, parseUnits('9', 6)), executor.address)
  const forbidden = getAddress('0x000000000000000000000000000000000000dEaD')
  await mustRevert('destination not allowlisted', manager, redeem(forbidden, parseUnits('1', 6)), executor.address)
  await mustRevert('untrusted caller cannot redeem', manager, redeem(recipient, parseUnits('1', 6)), attacker.address)
  const approveData = encodeFunctionData({
    abi: erc20Abi, functionName: 'approve', args: [attacker.address, parseUnits('10', 6)],
  })
  const approveAttempt = DelegationManager.encode.redeemDelegations({
    delegations: [[signedDelegation]],
    modes: [ExecutionMode.SingleDefault],
    executions: [[createExecution({ target: token, callData: approveData })]],
  })
  await mustRevert('approve cannot bypass transfer restriction', manager, approveAttempt, executor.address)

  // Verify that an unauthorized caller cannot revoke.
  const disableData = DelegationManager.encode.disableDelegation({ delegation: signedDelegation })
  await mustRevert('unauthorized caller cannot revoke', manager, disableData, attacker.address)

  // Real local ERC-4337 owner signing: *no* Anvil impersonation.
  // The EntryPoint processes a user operation signed by the user's test EOA.
  const entryPoint = smartAccount.entryPoint
  assert.ok(await publicClient.getBytecode({ address: entryPoint.address }),
    'Local EntryPoint missing: cannot demonstrate ERC-4337 user operation')
  const signedUserOperation = {
    sender: smartAccount.address,
    nonce: await smartAccount.getNonce(),
    callData: await smartAccount.encodeCalls([{ to: manager, data: disableData, value: 0n }]),
    callGasLimit: 2_000_000n,
    verificationGasLimit: 2_000_000n,
    preVerificationGas: 200_000n,
    maxFeePerGas: 1_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    signature: '0x' as Hex, // Placeholder; signature excluded from UserOp hash.
  }
  // Fund EntryPoint deposit so handleOps can charge the account.
  const depositHash = await deployerWallet.writeContract({
    address: entryPoint.address,
    abi: entryPoint.abi,
    functionName: 'depositTo',
    args: [smartAccount.address],
    value: parseEther('1'),
  })
  await receiptOk(depositHash, 'EntryPoint test deposit')

  const ownerSignature = await smartAccount.signUserOperation(signedUserOperation)
  const packedUserOperation = toPackedUserOperation({
    ...signedUserOperation,
    signature: ownerSignature,
  })
  const revokeHash = await deployerWallet.writeContract({
    address: entryPoint.address,
    abi: entryPoint.abi,
    functionName: 'handleOps',
    args: [[packedUserOperation], deployer.address],
    gas: 10_000_000n,
  })
  const revokeReceipt = await receiptOk(revokeHash, 'Owner-signed 4337 revocation')
  // EntryPoint.handleOps can mine successfully even when an inner user op fails.
  // An ordinary receipt.status check is NOT sufficient.
  const opEvents = parseEventLogs({
    abi: entryPoint.abi,
    logs: revokeReceipt.logs,
    eventName: 'UserOperationEvent',
    strict: true,
  })
  assert.equal(opEvents.length, 1, 'Expected exactly one ERC-4337 UserOperationEvent')
  assert.equal(opEvents[0].args.sender.toLowerCase(), smartAccount.address.toLowerCase(),
    'UserOperationEvent sender is not the human-owned smart account')
  assert.equal(opEvents[0].args.success, true, 'ERC-4337 inner operation failed although receipt succeeded')
  console.log('PASS: owner-signed 4337 revocation, confirmed UserOperationEvent.success=true:', revokeReceipt.transactionHash)
  await mustRevert('redeem after owner-signed local disableDelegation', manager, redeem(recipient, parseUnits('1', 6)), executor.address)
  console.log('LOCAL CONTRACT TESTS PASSED: limits, recipient, caller, approve, owner-signed revoke.')
  console.log('UNVERIFIED: Base Sepolia public network, Privy, public bundler.')
}

main().catch((error) => {
  console.error('LOCAL TEST FAILED:', error)
  process.exitCode = 1
})
