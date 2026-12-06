/**
 * ATARA Phase 0: independently inspectable Base Sepolia test.
 * NOT production software. Not audited. No real funds.
 *
 * This first experiment uses local THROWAWAY EOA keys; Privy owner
 * signing is a separate, UNVERIFIED follow-up integration.
 *
 * Outcomes: accepted 2 test USDC, rejected cumulative overspend,
 * rejected unauthorized recipient, revocation + rejected redemption.
 * Rejected calls use eth_call and DO NOT produce a transaction hash.
 */
import { strict as assert } from 'node:assert'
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
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  parseUnits,
  type Address,
  type Hex,
} from 'viem'
import { createBundlerClient, createPaymasterClient } from 'viem/account-abstraction'
import { privateKeyToAccount } from 'viem/accounts'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}. See .env.example. Never commit keys.`)
  return value
}

function testKey(name: string): Hex {
  const key = required(name)
  if (!/^0x[a-fA-F0-9]{64}$/.test(key)) throw new Error(`Invalid ${name} (hex private key expected)`)
  return key as Hex
}

function address(name: string): Address {
  return getAddress(required(name))
}

function transfer(token: Address, recipient: Address, amount: bigint) {
  const callData = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [recipient, amount],
  })
  return createExecution({ target: token, callData })
}

async function main() {
  if (process.env.RUN_TESTNET_TX !== 'true') {
    throw new Error('No broadcast. Set RUN_TESTNET_TX=true explicitly after reviewing the script.')
  }

  const rpcUrl = required('BASE_SEPOLIA_RPC_URL')
  const bundlerUrl = required('BUNDLER_RPC_URL')
  const tokenAddress = address('TEST_USDC_ADDRESS')
  // Canonical Circle USDC testnet contract on Base Sepolia.
  assert.equal(tokenAddress.toLowerCase(), '0x036cbd53842c5426634e7929541ec2318f3dcf7e', 'Unexpected test USDC contract')
  const recipient = address('TEST_ALLOWED_RECIPIENT')
  const owner = privateKeyToAccount(testKey('TEST_OWNER_PRIVATE_KEY'))
  const executor = privateKeyToAccount(testKey('TEST_EXECUTOR_PRIVATE_KEY'))
  assert.notEqual(owner.address.toLowerCase(), executor.address.toLowerCase(), 'Keys must be distinct')
  assert.notEqual(recipient.toLowerCase(), executor.address.toLowerCase(), 'Recipient must differ from executor')

  // MetaMask Kit v2 accepts a generic Viem Client. viem/chains' Base Sepolia
  // has OP Stack transaction formatting types incompatible with the kit's
  // generic Client type in this dependency combination.
  const chain = defineChain({
    id: 84532,
    name: 'Base Sepolia',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
    testnet: true,
  })
  const client = createPublicClient({ chain, transport: http(rpcUrl) })
  const chainId = await client.getChainId()
  assert.equal(chainId, 84532, 'ABORT: RPC is not Base Sepolia')

  const wallet = createWalletClient({
    chain,
    account: executor,
    transport: http(rpcUrl),
  })

  const paymasterUrl = process.env.PAYMASTER_RPC_URL
  const bundler = createBundlerClient({
    chain,
    client,
    transport: http(bundlerUrl),
    ...(paymasterUrl ? { paymaster: createPaymasterClient({ transport: http(paymasterUrl) }) } : {}),
  })

  const smartAccount = await toMetaMaskSmartAccount({
    client,
    implementation: Implementation.Hybrid,
    deployParams: [owner.address, [], [], []],
    deploySalt: '0x',
    signer: { account: owner },
  })

  // Smart account MUST be deployed before DelegationManager redemption.
  if (!(await smartAccount.isDeployed())) {
    console.log('Deploying new test-only Hybrid DeleGator:', smartAccount.address)
    const op = await bundler.sendUserOperation({
      account: smartAccount,
      calls: [{ to: smartAccount.address, data: '0x', value: 0n }],
    })
    const deployed = await bundler.waitForUserOperationReceipt({ hash: op })
    assert.equal(deployed.success, true, 'Smart account deployment user operation failed')
  }

  assert.ok(await client.getBytecode({ address: smartAccount.address }), 'Smart account not deployed')
  const tokenCode = await client.getBytecode({ address: tokenAddress })
  assert.ok(tokenCode && tokenCode !== '0x', 'Not an ERC20 contract: TEST_USDC_ADDRESS')

  const balance = await client.readContract({
    address: tokenAddress,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [smartAccount.address],
  })

  // Need at least 12: after successful 2, 9 remains affordable, but 2+9
  // exceeds the signed cap of 10. Avoid confusing an ERC20 balance error
  // with an on-chain delegation limit.
  const minimum = parseUnits('12', 6)
  if (balance < minimum) {
    throw new Error(`Fund test smart account ${smartAccount.address} with >=12 TEST USDC; current base units: ${balance}`)
  }

  const now = Math.floor(Date.now() / 1000)
  const expiry = now + 3600
  const delegation = createDelegation({
    from: smartAccount.address,
    to: executor.address,
    environment: smartAccount.environment,
    scope: {
      type: ScopeType.Erc20TransferAmount,
      tokenAddress,
      maxAmount: parseUnits('10', 6),
    },
    caveats: [
      { type: CaveatType.AllowedTargets, targets: [tokenAddress] },
      { type: CaveatType.AllowedMethods, selectors: ['transfer(address,uint256)'] },
      // ABI encoding: four selector bytes, then recipient in first 32-byte slot.
      // Do not match the amount slot, which remains subject to the total cap.
      { type: CaveatType.AllowedCalldata,
        startIndex: 4,
        value: encodeAbiParameters([{ name: 'recipient', type: 'address' }], [recipient]),
      },
      { type: CaveatType.Timestamp, afterThreshold: now - 30, beforeThreshold: expiry },
      { type: CaveatType.Redeemer, redeemers: [executor.address] },
      { type: CaveatType.ValueLte, maxValue: 0n },
    ],
  })

  const signature = await smartAccount.signDelegation({ delegation })
  const signedDelegation = { ...delegation, signature }
  const manager = smartAccount.environment.DelegationManager

  function redeemData(to: Address, amount: bigint): Hex {
    return DelegationManager.encode.redeemDelegations({
      delegations: [[signedDelegation]],
      modes: [ExecutionMode.SingleDefault],
      executions: [[transfer(tokenAddress, to, amount)]],
    })
  }

  async function mustRevert(label: string, data: Hex) {
    try {
      await client.call({ account: executor.address, to: manager, data })
      throw new Error(`FAIL: ${label}: contract accepted eth_call`)
    } catch (e) {
      const msg = String(e)
      if (msg.startsWith('Error: FAIL:')) throw e
      if (!/revert|execution reverted|custom error|call execution error/i.test(msg)) {
        throw new Error(`INCONCLUSIVE: ${label}: RPC error rather than a proven revert: ${msg}`)
      }
      console.log(`PASS: on-chain contract rejects ${label} (eth_call; no transaction hash)`)
    }
  }

  // Always attempt owner-signed revocation, even if an assertion fails.
  // If revocation itself fails, STOP: never treat the spike as safe.
  let accepted: Hex | undefined
  let revokeOperation: Hex | undefined
  let failure: unknown
  try {
    accepted = await wallet.sendTransaction({
      to: manager,
      data: redeemData(recipient, parseUnits('2', 6)),
    })
    const acceptedReceipt = await client.waitForTransactionReceipt({ hash: accepted })
    assert.equal(acceptedReceipt.status, 'success', 'Authorized transfer reverted')
    console.log('PASS authorized 2 test USDC:', accepted)

    // 2+9 exceeds 10. Check using a live-chain contract call, not ATARA rules.
    await mustRevert('cumulative 2+9 > 10', redeemData(recipient, parseUnits('9', 6)))

    const forbidden = getAddress('0x000000000000000000000000000000000000dEaD')
    await mustRevert('different recipient', redeemData(forbidden, parseUnits('1', 6)))
  } catch (error) {
    failure = error
  } finally {
    try {
      // Revocation MUST originate from the user's smart account.
      const disableData = DelegationManager.encode.disableDelegation({ delegation: signedDelegation })
      revokeOperation = await bundler.sendUserOperation({
        account: smartAccount,
        calls: [{ to: manager, data: disableData }],
      })
      const revoked = await bundler.waitForUserOperationReceipt({ hash: revokeOperation })
      assert.equal(revoked.success, true, 'Revocation user operation failed')
      console.log('PASS revocation user operation:', revokeOperation)
      await mustRevert('payment after revocation', redeemData(recipient, parseUnits('1', 6)))
    } catch (revocationError) {
      console.error('CRITICAL: REVOCATION FAILED OR UNVERIFIED. Act manually via owner wallet.', revocationError)
      if (!failure) failure = revocationError
    }
  }
  if (failure) throw failure
  assert.ok(accepted && revokeOperation, 'Missing required transaction/user-operation evidence')

  console.log(JSON.stringify({
    testnet: 'Base Sepolia',
    chainId,
    smartAccount: smartAccount.address,
    owner: owner.address,
    executor: executor.address,
    delegationManager: manager,
    authorizedTransferTransaction: accepted,
    revocationUserOperation: revokeOperation,
    rejectedTests: ['overspend: eth_call', 'unauthorized recipient: eth_call', 'after revocation: eth_call'],
    privyIntegrationVerified: false,
  }, null, 2))
}

main().catch((err) => {
  console.error('PHASE 0 FAILED OR INCONCLUSIVE:', err instanceof Error ? err.message : String(err))
  process.exitCode = 1
})
