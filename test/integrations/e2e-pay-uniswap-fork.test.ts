// The Uniswap facilitator and its executor against the contracts that are deployed on Ethereum mainnet: anvil (a local node in Docker) forks the chain, so the
// pinned router, quoter and Permit2 are the real ones and a swap the executor signs is run by them. What is under test is what no table of canned answers can
// show: that the pinned addresses are the deployments they are named for, that a quote of the quoter prices the call the router runs, that the router pays the
// payee the exact amount asked and keeps nothing, that the decoder reads the bytes that were signed, and that the approvals a token needs are exactly the cap.
// Opt-in: it needs ORIVON_DEVNETS=1, Docker, and the JSON-RPC address of a mainnet node to fork (it is read on demand, a few thousand calls at most), and it is
// skipped, with the reason printed, without them (test/support/devnets/README.md).
//
//   ORIVON_DEVNETS=1 ORIVON_DEVNET_FORK_RPC=https://ethereum-rpc.publicnode.com npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-uniswap-fork.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex as viemHex, decodeAbiParameters, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { ethereumAsset } from '../../src/payments/assets.js'
import { checkQuotedLeg } from '../../src/payments/check-quote.js'
import { createUniswapFacilitator } from '../../src/payments/facilitators/uniswap.js'
import type { LegRequest } from '../../src/payments/types.js'
import { confirmedLeg } from '../../src/main/payments/executors/executor.js'
import type { ConfirmedLeg, LegState } from '../../src/main/payments/executors/executor.js'
import { PortError } from '../../src/main/payments/executors/ports.js'
import type { EthReceipt, EthTransaction } from '../../src/main/payments/executors/ports.js'
import { createUniswapExecutor } from '../../src/main/payments/executors/uniswap.js'
import type { UniswapPorts } from '../../src/main/payments/executors/uniswap.js'
import { readUniversalRouterCall } from '../../src/wallet/eth/decoders/universal-router.js'
import { PERMIT2 } from '../../src/wallet/eth/eth-known.js'
import { MULTICALL3 } from '../../src/wallet/eth/eth-token-calls.js'
import { pinnedTokenBySymbol } from '../../src/wallet/eth/tokens.js'
import { decodePermit2Allowance, encodeAllowance, encodePermit2Allowance, encodeQuotePath, encodeQuoteSingle, exactOutputPath } from '../../src/wallet/eth/uniswap-calls.js'
import { UNISWAP_DEPLOYMENTS } from '../../src/wallet/eth/uniswap-contracts.js'
import { skipReason, startAnvil } from '../support/devnets/anvil.js'
import type { RunningAnvil } from '../support/devnets/anvil.js'

const FORK_RPC = process.env['ORIVON_DEVNET_FORK_RPC']
const SKIP = skipReason() ?? (FORK_RPC === undefined ? 'a fork spec needs the JSON-RPC address of a mainnet node in ORIVON_DEVNET_FORK_RPC' : undefined)
if (SKIP !== undefined) console.log(`[devnets] e2e-pay-uniswap-fork is skipped: ${SKIP}`)

const NOW = (): number => Date.now()
const PAYER = { origin: 'https://shop.eth' }
// Fresh keys, since the well-known ones of anvil hold code on mainnet that forwards whatever they receive, and a refund must be seen to arrive.
const account = privateKeyToAccount(generatePrivateKey())
const PAYEE = privateKeyToAccount(generatePrivateKey()).address
const shortPayee = `${PAYEE.slice(0, 6)}...${PAYEE.slice(-4)}`
const signal = new AbortController().signal
const [{ router: ROUTER, olderRouters: [OLDER_ROUTER], quoter: QUOTER }] = UNISWAP_DEPLOYMENTS as [typeof UNISWAP_DEPLOYMENTS[number]]
const contractOf = (symbol: string): string => pinnedTokenBySymbol(1, symbol)?.contract ?? ''
const [USDC, WETH, DAI] = [contractOf('USDC'), contractOf('WETH'), contractOf('DAI')]
/** The factory of Uniswap v3 on mainnet, which the pinned quoter was deployed with. */
const V3_FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984'
const USDC_AMOUNT = 1_500_000_000n

const views = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function factory() view returns (address)',
  'function WETH9() view returns (address)'
])

let anvil: RunningAnvil | undefined

beforeAll(async () => {
  if (SKIP !== undefined) return
  // The chain id of mainnet, so that an asset of mainnet is the asset of this chain.
  anvil = await startAnvil({ chainId: 1, forkUrl: FORK_RPC as string })
  await rpc('anvil_setBalance', [account.address, `0x${(10_000n * 10n ** 18n).toString(16)}`])
}, 600_000)

afterAll(async () => {
  await anvil?.close()
})

async function rpc (method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch((anvil as RunningAnvil).url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const body = await response.json() as { result?: unknown, error?: { message: string } }
  if (body.error !== undefined) throw new PortError(/nonce too low|already known/i.test(body.error.message) ? 'rejected' : 'unavailable', body.error.message)
  return body.result
}

const quantity = (value: unknown): bigint => BigInt(value as string)
const call = async (to: string, data: Uint8Array): Promise<Uint8Array> => hexToBytes(String(await rpc('eth_call', [{ to, data: viemHex(data) }, 'latest'])).slice(2))
const word = async (to: string, data: Uint8Array): Promise<bigint> => BigInt(viemHex((await call(to, data)).subarray(0, 32)))
const tokenBalance = async (token: string, owner: string): Promise<bigint> =>
  await word(token, hexToBytes(encodeFunctionData({ abi: views, functionName: 'balanceOf', args: [owner as `0x${string}`] }).slice(2)))
const ethBalance = async (address: string): Promise<bigint> => quantity(await rpc('eth_getBalance', [address, 'latest']))

/** The ports of the executor, signing with anvil's first account; every transaction the executor asks to sign is kept. */
const signed: EthTransaction[] = []
const ports: UniswapPorts = {
  eth: {
    chainId: async () => Number(quantity(await rpc('eth_chainId', []))),
    address: async () => account.address,
    fees: async () => {
      const price = quantity(await rpc('eth_gasPrice', []))
      return { maxFeePerGas: price * 2n, maxPriorityFeePerGas: price < 1_000_000_000n ? price : 1_000_000_000n }
    },
    balance: async (address) => await ethBalance(address),
    tokenBalance: async (token, owner) => await tokenBalance(token, owner),
    transactionCount: async (address) => Number(quantity(await rpc('eth_getTransactionCount', [address, 'latest']))),
    estimateGas: async (request) => Number(quantity(await rpc('eth_estimateGas', [{ from: request.from, to: request.to, ...(request.data === undefined ? {} : { data: viemHex(request.data) }), ...(request.value === undefined ? {} : { value: `0x${request.value.toString(16)}` }) }]))),
    send: async (raw) => String(await rpc('eth_sendRawTransaction', [viemHex(raw)])),
    isKnown: async (txid) => (await rpc('eth_getTransactionByHash', [txid])) !== null,
    receipt: async (txid) => {
      const found = await rpc('eth_getTransactionReceipt', [txid]) as { transactionHash: string, status: string, blockNumber: string, logs: { address: string, topics: string[], data: string }[] } | null
      if (found === null) return null
      const receipt: EthReceipt = {
        transactionHash: found.transactionHash,
        status: Number(quantity(found.status)),
        blockNumber: Number(quantity(found.blockNumber)),
        logs: found.logs.map((log) => ({ address: log.address, topics: log.topics, data: hexToBytes(log.data.slice(2)) }))
      }
      return { receipt, verified: true }
    },
    input: async (txid) => {
      const found = await rpc('eth_getTransactionByHash', [txid]) as { hash: string, input: string } | null
      return found === null ? null : { transactionHash: found.hash, input: hexToBytes(found.input.slice(2)), verified: true }
    },
    code: async () => new Uint8Array()
  },
  sign: {
    ethereum: async (transaction) => {
      signed.push(transaction)
      return hexToBytes((await account.signTransaction({
        type: 'eip1559',
        chainId: transaction.chainId,
        nonce: transaction.nonce,
        to: transaction.to as `0x${string}`,
        value: transaction.value === undefined ? 0n : BigInt(transaction.value),
        ...(transaction.data === undefined ? {} : { data: viemHex(transaction.data) }),
        gas: BigInt(transaction.gas),
        maxFeePerGas: BigInt(transaction.maxFeePerGas),
        maxPriorityFeePerGas: BigInt(transaction.maxPriorityFeePerGas)
      })).slice(2))
    },
    bitcoin: async () => { throw new Error('no Bitcoin here') },
    leafSpend: async () => { throw new Error('no leaf spend in this rig') }
  },
  call: async (to, data) => await call(to, data)
}

const facilitator = createUniswapFacilitator({
  now: NOW,
  receiptsProvable: () => true,
  ethereumChain: async () => 1,
  ethereumFees: async () => await ports.eth.fees(signal),
  call: async (to, data) => await call(to, data).catch(() => null)
})
const executor = (): ReturnType<typeof createUniswapExecutor> => createUniswapExecutor({ now: NOW, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => ports })

async function confirm (request: LegRequest, destination: string): Promise<ConfirmedLeg> {
  const [quoted] = await facilitator.quote(request)
  const checked = checkQuotedLeg(quoted, request, facilitator, NOW(), { maxQuoteLifetimeMs: 300_000 })
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return confirmedLeg({ leg: checked.leg, prepared: await facilitator.prepare(checked.leg, { destination }), destination, payer: PAYER })
}

async function untilDone (run: ReturnType<typeof createUniswapExecutor>, from: LegState): Promise<LegState> {
  let state = from
  for (let turn = 0; turn < 20 && state.phase !== 'done' && state.phase !== 'failed'; turn += 1) state = await run.advance(state, signal)
  return state
}

/** What a mined transaction cost in gas, in wei. */
async function gasPaid (txid: string): Promise<bigint> {
  const found = await rpc('eth_getTransactionReceipt', [txid]) as { gasUsed: string, effectiveGasPrice: string }
  return quantity(found.gasUsed) * quantity(found.effectiveGasPrice)
}

const dai = {
  /** The slot of `balanceOf[owner]` of DAI, a mapping at slot 2. */
  slot: (owner: string): `0x${string}` => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [owner as `0x${string}`, 2n]))
}

it.skipIf(SKIP !== undefined)('the pinned addresses are the deployments they are named for: code at each, the quoter\'s factory and wrapped Ether are the pinned ones', async () => {
  for (const address of [ROUTER, OLDER_ROUTER, QUOTER, PERMIT2, MULTICALL3, USDC, WETH, DAI]) {
    expect(String(await rpc('eth_getCode', [address, 'latest'])).length, address).toBeGreaterThan(100)
  }
  const factory = await call(QUOTER, hexToBytes(encodeFunctionData({ abi: views, functionName: 'factory' }).slice(2)))
  const weth = await call(QUOTER, hexToBytes(encodeFunctionData({ abi: views, functionName: 'WETH9' }).slice(2)))
  expect(`0x${viemHex(factory.subarray(12)).slice(2)}`.toLowerCase()).toBe(V3_FACTORY.toLowerCase())
  expect(`0x${viemHex(weth.subarray(12)).slice(2)}`.toLowerCase()).toBe(WETH.toLowerCase())
}, 120_000)

it.skipIf(SKIP !== undefined)('prices a path of one pool as the single quote does, and a path only when it is written from the token out to the token in', async () => {
  const single = await word(QUOTER, encodeQuoteSingle(WETH, USDC, USDC_AMOUNT, 500))
  const path = await word(QUOTER, encodeQuotePath(exactOutputPath([WETH, USDC], [500]), USDC_AMOUNT))
  expect(single).toBeGreaterThan(0n)
  expect(path).toBe(single)

  // 1,500 USDC cost about 1,500 DAI whichever way the pools are walked; the path written the other way asks for 1.5 millionths of a DAI, paid in USDC.
  const right = await word(QUOTER, encodeQuotePath(exactOutputPath([DAI, WETH, USDC], [3000, 500]), USDC_AMOUNT))
  expect(right).toBeGreaterThan(1_000n * 10n ** 18n)
  expect(right).toBeLessThan(3_000n * 10n ** 18n)
  const wrong = await word(QUOTER, encodeQuotePath(exactOutputPath([USDC, WETH, DAI], [500, 3000]), USDC_AMOUNT)).catch(() => 0n)
  expect(wrong).toBeLessThan(10n ** 9n)
}, 120_000)

it.skipIf(SKIP !== undefined)('pays 1,500 USDC for Ether: the payee gets exactly that, the router keeps nothing, the payer gets the margin back and the decoder reads what was signed', async () => {
  const routerHeld = [await ethBalance(ROUTER), await tokenBalance(WETH, ROUTER), await tokenBalance(USDC, ROUTER)]
  const payeeBefore = await tokenBalance(USDC, PAYEE)
  const payerBefore = await ethBalance(account.address)
  signed.length = 0

  const confirmed = await confirm({ from: ethereumAsset('mainnet', 'ETH'), to: ethereumAsset('mainnet', 'USDC'), amount: USDC_AMOUNT }, PAYEE)
  const cap = confirmed.leg.input
  const run = executor()
  const held = await run.start(confirmed, signal)
  expect(held.phase).toBe('signed')
  expect(signed).toHaveLength(1)

  const reading = readUniversalRouterCall(signed[0]?.to ?? '', 1n, signed[0]?.data ?? new Uint8Array(), BigInt(signed[0]?.value ?? '0x0'))
  expect(reading?.headline).toBe(`Swap up to ${/[\d.]+/.exec(reading?.headline ?? '')?.[0] ?? ''} ETH for 1,500 USDC to ${shortPayee} on Uniswap`)
  expect(reading?.severe).toBeUndefined()

  const done = await untilDone(run, held)
  expect(done.phase).toBe('done')
  expect(await tokenBalance(USDC, PAYEE) - payeeBefore).toBe(USDC_AMOUNT)
  expect([await ethBalance(ROUTER), await tokenBalance(WETH, ROUTER), await tokenBalance(USDC, ROUTER)]).toEqual(routerHeld)

  const spent = payerBefore - await ethBalance(account.address) - await gasPaid(done.txid)
  expect(spent).toBeGreaterThan(0n)
  expect(spent).toBeLessThanOrEqual(cap)
  // The pools did not move, so what was paid is the quote, and what the cap held above it came back.
  expect(spent * 10_050n / 10_000n).toBeGreaterThanOrEqual(cap - 1n)
  expect(cap - spent).toBeGreaterThan(0n)
}, 180_000)

it.skipIf(SKIP !== undefined)('pays 1,500 USDC for a token: it lets Permit2 take exactly the cap and the router take it from Permit2, and nothing more', async () => {
  await rpc('anvil_setStorageAt', [DAI, dai.slot(account.address), `0x${(5_000n * 10n ** 18n).toString(16).padStart(64, '0')}`])
  expect(await tokenBalance(DAI, account.address)).toBe(5_000n * 10n ** 18n)
  const payeeBefore = await tokenBalance(USDC, PAYEE)
  const routerHeld = [await ethBalance(ROUTER), await tokenBalance(DAI, ROUTER), await tokenBalance(USDC, ROUTER)]
  signed.length = 0

  const confirmed = await confirm({ from: ethereumAsset('mainnet', 'DAI'), to: ethereumAsset('mainnet', 'USDC'), amount: USDC_AMOUNT }, PAYEE)
  const cap = confirmed.leg.input
  const run = executor()
  const held = await run.start(confirmed, signal)
  expect(held.phase).toBe('signed')

  // Two allowances were signed and mined before the router call, each of exactly the cap.
  expect(signed.map((transaction) => transaction.to.toLowerCase())).toEqual([DAI.toLowerCase(), PERMIT2.toLowerCase(), ROUTER.toLowerCase()])
  expect(await word(DAI, encodeAllowance(account.address, PERMIT2))).toBe(cap)
  const lent = decodePermit2Allowance(await call(PERMIT2, encodePermit2Allowance(account.address, DAI, ROUTER)))
  expect(lent?.amount).toBe(cap)
  expect(lent?.expiration).toBe(BigInt(Math.floor(confirmed.leg.expiresAt / 1000)))
  const reading = readUniversalRouterCall(signed[2]?.to ?? '', 1n, signed[2]?.data ?? new Uint8Array(), 0n)
  expect(reading?.headline).toBe(`Swap up to ${/[\d.,]+/.exec(reading?.headline ?? '')?.[0] ?? ''} DAI for 1,500 USDC to ${shortPayee} on Uniswap`)

  const done = await untilDone(run, held)
  expect(done.phase).toBe('done')
  expect(await tokenBalance(USDC, PAYEE) - payeeBefore).toBe(USDC_AMOUNT)
  expect([await ethBalance(ROUTER), await tokenBalance(DAI, ROUTER), await tokenBalance(USDC, ROUTER)]).toEqual(routerHeld)
  const spent = 5_000n * 10n ** 18n - await tokenBalance(DAI, account.address)
  expect(spent).toBeGreaterThan(0n)
  expect(spent).toBeLessThanOrEqual(cap)
  // What Permit2 may still take is the cap less what it took: never more than the person confirmed.
  expect(await word(DAI, encodeAllowance(account.address, PERMIT2))).toBe(cap - spent)
}, 240_000)
