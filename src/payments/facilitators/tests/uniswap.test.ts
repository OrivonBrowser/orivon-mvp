import { describe, expect, it } from 'vitest'
import { bytesToHex } from 'viem'
import { PINNED_TOKENS } from '../../../wallet/eth/tokens.js'
import { MULTICALL3 } from '../../../wallet/eth/eth-token-calls.js'
import { exactOutputPath } from '../../../wallet/eth/uniswap-calls.js'
import { UNISWAP_DEPLOYMENTS } from '../../../wallet/eth/uniswap-contracts.js'
import { ethereumAsset } from '../../assets.js'
import { checkQuotedLeg } from '../../check-quote.js'
import { composeRoutes } from '../../compose.js'
import { changesOnPrepare, FeeUnreadable } from '../../facilitator.js'
import { APPROVAL_GAS_LIMIT, MAX_ETH_FEE_PER_GAS, SWAP_GAS_LIMIT } from '../../fees.js'
import type { Leg, LegRequest } from '../../types.js'
import { APPROVAL_GAS_ESTIMATE, createUniswapFacilitator, priceRoutes, QUOTE_LIFETIME_MS, SWAP_GAS_ESTIMATE, TOKEN_QUOTE_LIFETIME_MS, UNISWAP_ID, UNISWAP_ORIGIN, UniswapRefusal } from '../uniswap.js'
import type { UniswapDeps } from '../uniswap.js'
import { amountInMaxOf, candidateRoutes, readSwapPair, swapCall } from '../uniswap-swap.js'
import { node, single } from './uniswap-node.js'
import type { Asked, Pools } from './uniswap-node.js'

const NOW = 1_800_000_000_000
const LIMITS = { maxQuoteLifetimeMs: 300_000 }
const FEES = { maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }
const PAYEE = '0x2222222222222222222222222222222222222222'
const [DEPLOYMENT] = UNISWAP_DEPLOYMENTS
const ROUTER = DEPLOYMENT?.router ?? ''
const QUOTER = DEPLOYMENT?.quoter ?? ''
const token = (symbol: string): string => PINNED_TOKENS.find((entry) => entry.chainId === 1 && entry.symbol === symbol)?.contract ?? ''
const [WETH, USDC, DAI] = [token('WETH'), token('USDC'), token('DAI')]
const asset = (symbol: string): LegRequest['from'] => ethereumAsset('mainnet', symbol)
const request = (from: string, to: string, amount: bigint): LegRequest => ({ from: asset(from), to: asset(to), amount })

const ONE_THIRD = 5n * 10n ** 17n

function rig (pools: Pools, over: Partial<UniswapDeps> = {}) {
  const asked: Asked[] = []
  const deps: UniswapDeps = { now: () => NOW, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => FEES, call: node(pools, asked), ...over }
  return { facilitator: createUniswapFacilitator(deps), asked }
}

async function legOf (facilitator: ReturnType<typeof rig>['facilitator'], quoted: LegRequest): Promise<Leg> {
  const [raw] = await facilitator.quote(quoted)
  const checked = checkQuotedLeg(raw, quoted, facilitator, NOW, LIMITS)
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return checked.leg
}

describe('the pairs Uniswap serves', () => {
  it('serves a coin or a token for a pinned token, never an asset for itself', () => {
    const { facilitator } = rig(() => undefined)
    const serves = (from: string, to: string): boolean | undefined => facilitator.serves?.(asset(from), asset(to))
    expect(serves('ETH', 'USDC')).toBe(true)
    expect(serves('DAI', 'USDC')).toBe(true)
    expect(serves('USDC', 'USDT')).toBe(true)
    expect(serves('USDC', 'USDC')).toBe(false)
    expect(serves('ETH', 'ETH')).toBe(false)
  })

  it.each([
    ['Tether as the input, whose approve refuses to change an allowance', 'USDT', 'USDC'],
    ['the wrapped coin as the output', 'USDC', 'WETH'],
    ['the wrapped coin as the input', 'WETH', 'USDC'],
    ['a coin for its wrapped form', 'ETH', 'WETH']
  ])('serves no pair with %s', (_name, from, to) => {
    expect(readSwapPair(asset(from), asset(to))).toBeUndefined()
  })

  it('serves nothing on a test network, for Bitcoin or for an asset that is not pinned', () => {
    expect(readSwapPair(ethereumAsset('sepolia', 'ETH'), ethereumAsset('sepolia', 'USDC'))).toBeUndefined()
    expect(readSwapPair({ code: 'BTC_0_1', asset: 'BTC' }, asset('USDC'))).toBeUndefined()
    expect(readSwapPair(asset('ETH'), { code: 'ETH_0_1', asset: USDC })).toBeUndefined()
    expect(readSwapPair(asset('ETH'), asset('SHIB'))).toBeUndefined()
  })
})

describe('the routes a quote prices', () => {
  it('are the pools of the pair at the three fees, and for two tokens the pairs of pools through the wrapped coin', () => {
    const coin = readSwapPair(asset('ETH'), asset('USDC'))
    const tokens = readSwapPair(asset('DAI'), asset('USDC'))
    expect(candidateRoutes(coin as never).map((route) => route.fees)).toEqual([[500], [3000], [10000]])
    expect(candidateRoutes(coin as never).every((route) => route.tokens[0] === WETH)).toBe(true)
    const hops = candidateRoutes(tokens as never).filter((route) => route.tokens.length === 3)
    expect(hops.map((route) => route.fees)).toEqual([[500, 500], [500, 3000], [3000, 500], [3000, 3000]])
    expect(hops.every((route) => route.tokens[1] === WETH && route.tokens[0] === DAI && route.tokens[2] === USDC)).toBe(true)
  })

  it('are asked of QuoterV2 with the path written from the token out back to the token in', async () => {
    const { facilitator, asked } = rig((key) => key === `path:${bytesToHex(exactOutputPath([DAI, WETH, USDC], [3000, 500]))}` ? 1_510n * 10n ** 18n : undefined)
    const [quoted] = await facilitator.quote(request('DAI', 'USDC', 1_500_000_000n))
    expect(quoted?.input).toBe(amountInMaxOf(1_510n * 10n ** 18n))
    const keys = asked[0]?.keys ?? []
    expect(keys).toContain(`path:0x${USDC.slice(2).toLowerCase()}000bb8${WETH.slice(2).toLowerCase()}0001f4${DAI.slice(2).toLowerCase()}`)
    expect(keys).toContain(single(DAI, USDC, 500))
    expect(keys.some((key) => key.startsWith('path:0x') && key.startsWith(`path:0x${DAI.slice(2).toLowerCase()}`))).toBe(false)
  })
})

describe('a quote', () => {
  const prices: Pools = (key) => ({ [single(WETH, USDC, 500)]: ONE_THIRD, [single(WETH, USDC, 3000)]: ONE_THIRD - 10n ** 15n })[key]

  it('prices every route in one read of the person\'s node and takes the cheapest', async () => {
    const { facilitator, asked } = rig(prices)
    const leg = await legOf(facilitator, request('ETH', 'USDC', 1_500_000_000n))
    expect(asked).toHaveLength(1)
    expect(asked[0]?.to).toBe(MULTICALL3)
    expect(new Set(asked[0]?.targets)).toEqual(new Set([QUOTER]))
    expect(leg).toMatchObject({ mechanism: 'swap', facilitator: UNISWAP_ID, provider: UNISWAP_ORIGIN, custody: 'none', output: 1_500_000_000n, target: ROUTER })
    expect(leg.input).toBe(amountInMaxOf(ONE_THIRD - 10n ** 15n))
    expect(leg.inputs.whoCanStop).toEqual(['nobody'])
    expect(leg.expiresAt).toBe(NOW + QUOTE_LIFETIME_MS)
  })

  it('allows the quote and half a percent more, rounded up, so a swap that costs the quote never runs out of room', () => {
    expect(amountInMaxOf(10_000n)).toBe(10_050n)
    expect(amountInMaxOf(1n)).toBe(2n)
    expect(amountInMaxOf(ONE_THIRD)).toBe(502_500_000_000_000_000n)
  })

  it('charges the network fee of the swap, and of two approvals more for a token', async () => {
    const { facilitator } = rig((key) => key.startsWith('single:') ? 10n ** 21n : undefined)
    const coin = await legOf(facilitator, request('ETH', 'USDC', 1_500_000_000n))
    const tokenLeg = await legOf(facilitator, request('DAI', 'USDC', 1_500_000_000n))
    expect(coin.fee).toEqual({ asset: asset('ETH'), amount: SWAP_GAS_ESTIMATE * FEES.maxFeePerGas })
    expect(tokenLeg.fee.amount).toBe((SWAP_GAS_ESTIMATE + 2n * APPROVAL_GAS_ESTIMATE) * FEES.maxFeePerGas)
    expect(tokenLeg.duration.worst).toBeGreaterThan(coin.duration.worst)
    expect(tokenLeg.expiresAt).toBe(NOW + TOKEN_QUOTE_LIFETIME_MS)
    expect(coin.expiresAt).toBe(NOW + QUOTE_LIFETIME_MS)
  })

  it('reserves the most gas the executor signs for the swap, and for a token the two allowances before it, whatever the sheet shows as the fee', async () => {
    const { facilitator } = rig((key) => key.startsWith('single:') ? 10n ** 21n : undefined)
    const coin = await legOf(facilitator, request('ETH', 'USDC', 1_500_000_000n))
    const tokenLeg = await legOf(facilitator, request('DAI', 'USDC', 1_500_000_000n))
    expect(coin.network).toEqual({ kind: 'gas', asset: asset('ETH'), amount: SWAP_GAS_LIMIT * FEES.maxFeePerGas })
    expect(tokenLeg.network).toEqual({ kind: 'gas', asset: asset('ETH'), amount: (SWAP_GAS_LIMIT + 2n * APPROVAL_GAS_LIMIT) * FEES.maxFeePerGas })
  })

  it('is empty where no pool prices the amount, where the node cannot answer, or where a price is not a number of units', async () => {
    expect(await rig(() => undefined).facilitator.quote(request('ETH', 'USDC', 1n))).toEqual([])
    expect(await rig(() => 0n).facilitator.quote(request('ETH', 'USDC', 1n))).toEqual([])
    expect(await rig(prices, { call: async () => null }).facilitator.quote(request('ETH', 'USDC', 1n))).toEqual([])
    expect(await rig(prices, { call: async () => { throw new Error('down') } }).facilitator.quote(request('ETH', 'USDC', 1n))).toEqual([])
    expect(await rig(prices, { call: async () => Uint8Array.from([1, 2, 3]) }).facilitator.quote(request('ETH', 'USDC', 1n))).toEqual([])
  })

  it('is empty without the light client, on another chain than mainnet, at an absurd fee, or for a pair it does not serve', async () => {
    expect(await rig(prices, { receiptsProvable: () => false }).facilitator.quote(request('ETH', 'USDC', 1n))).toEqual([])
    expect(await rig(prices, { ethereumChain: async () => 11155111 }).facilitator.quote(request('ETH', 'USDC', 1n))).toEqual([])
    expect(await rig(prices, { ethereumChain: async () => null }).facilitator.quote(request('ETH', 'USDC', 1n))).toEqual([])
    await expect(rig(prices, { ethereumFees: async () => ({ maxFeePerGas: MAX_ETH_FEE_PER_GAS + 1n, maxPriorityFeePerGas: 1n }) }).facilitator.quote(request('ETH', 'USDC', 1n))).rejects.toBeInstanceOf(FeeUnreadable)
    await expect(rig(prices, { ethereumFees: async () => null }).facilitator.quote(request('ETH', 'USDC', 1n))).rejects.toBeInstanceOf(FeeUnreadable)
    expect(await rig(prices).facilitator.quote(request('USDC', 'USDC', 1n))).toEqual([])
    expect(await rig(prices).facilitator.quote(request('ETH', 'USDC', 0n))).toEqual([])
  })

  it('asks for the pair and the amount and puts nothing of the person in the read', async () => {
    const { facilitator, asked } = rig(prices)
    await facilitator.quote(request('ETH', 'USDC', 1_500_000_000n))
    const everything = JSON.stringify(asked)
    expect(everything).not.toContain(PAYEE.slice(2).toLowerCase())
  })

  it('is one the planner composes into a route when the person holds the coin', async () => {
    const { facilitator } = rig(prices)
    const result = await composeRoutes({
      ask: { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: asset('USDC'), amount: '1500' }] },
      holdings: [{ asset: asset('ETH'), balance: 10n ** 18n }],
      quoters: [facilitator],
      supported: [{ asset: asset('ETH'), decimals: 18 }, { asset: asset('USDC'), decimals: 6 }],
      now: NOW
    })
    expect(result.routes).toHaveLength(1)
    expect(result.routes[0]?.legs.map((leg) => leg.mechanism)).toEqual(['swap'])
    expect(result.routes[0]?.paymentType).toBe('ethereum')
  })
})

describe('preparing a leg', () => {
  const prices: Pools = (key) => key === single(WETH, USDC, 500) ? ONE_THIRD : undefined

  it('keeps the numbers the person confirmed and names the router, which changes nothing of the sheet', async () => {
    const { facilitator } = rig(prices)
    const leg = await legOf(facilitator, request('ETH', 'USDC', 1_500_000_000n))
    const prepared = await facilitator.prepare(leg, { destination: PAYEE })
    expect(prepared).toEqual({ input: leg.input, output: leg.output, fee: leg.fee, target: ROUTER })
    expect(changesOnPrepare(leg, prepared)).toEqual([])
  })

  it.each([
    ['a destination that is not an address', 'shop.eth', 'destination'],
    ['the zero address', '0x0000000000000000000000000000000000000000', 'lost-funds'],
    ['a token contract, which cannot give funds back', USDC, 'lost-funds'],
    ['the router\'s stand-in for the caller', '0x0000000000000000000000000000000000000001', 'lost-funds'],
    ['the router\'s stand-in for itself', '0x0000000000000000000000000000000000000002', 'lost-funds'],
    ['the router', ROUTER, 'lost-funds']
  ])('refuses %s', async (_name, destination, reason) => {
    const { facilitator } = rig(prices)
    const leg = await legOf(facilitator, request('ETH', 'USDC', 1_500_000_000n))
    const error: unknown = await facilitator.prepare(leg, { destination }).then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(UniswapRefusal)
    expect((error as UniswapRefusal).reason).toBe(reason)
  })

  it('says before prepare which payees it would refuse, and sends nothing anywhere to do so', async () => {
    const { facilitator } = rig(prices)
    const leg = await legOf(facilitator, request('ETH', 'USDC', 1_500_000_000n))
    expect(await facilitator.checkDestination?.(leg, PAYEE)).toBeUndefined()
    expect(await facilitator.checkDestination?.(leg, USDC)).toMatch(/token contract/)
    expect(await facilitator.checkDestination?.(leg, 'shop.eth')).toMatch(/not an Ethereum address/)
    expect(await facilitator.checkDestination?.({ ...leg, mechanism: 'transfer' as const } as Leg, PAYEE)).toMatch(/not a leg/)
  })

  it('refuses a leg that is not a swap of this facilitator, or whose target is not the pinned router', async () => {
    const { facilitator } = rig(prices)
    const leg = await legOf(facilitator, request('ETH', 'USDC', 1_500_000_000n))
    for (const other of [{ ...leg, mechanism: 'transfer' as const }, { ...leg, target: PAYEE }, { ...leg, target: undefined }, { ...leg, to: asset('WETH') }]) {
      await expect(facilitator.prepare(other as Leg, { destination: PAYEE })).rejects.toBeInstanceOf(UniswapRefusal)
    }
  })
})

describe('the router call a leg is run with', () => {
  it('prices the same route it pays: a quote of a one-pool path equals the single quote of that pool in the plan', async () => {
    const coin = readSwapPair(asset('ETH'), asset('USDC'))
    const priced = await priceRoutes(node((key) => key === single(WETH, USDC, 500) ? 7n : key === single(WETH, USDC, 3000) ? 9n : undefined), coin as never, 1n)
    expect(priced).toEqual({ route: { tokens: [WETH, USDC], fees: [500] }, amountIn: 7n })
    const call = swapCall({ pair: coin as never, route: priced?.route as never, amountOut: 1n, amountInMax: 8n, recipient: PAYEE, deadline: 1n })
    expect(call.to).toBe(ROUTER)
    expect(call.value).toBe(8n)
  })
})
