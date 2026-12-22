import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { PERMIT2 } from '../../../wallet/eth/eth-known.js'
import { PINNED_TOKENS } from '../../../wallet/eth/tokens.js'
import { exactOutputPath } from '../integration/calls.js'
import { MAINNET } from '../integration/contracts.js'
import { amountInMaxOf, candidateRoutes, priceRoutes, readPayee, readSwapPair, swapCall, transactionsOf } from '../integration/swap.js'
import type { SwapPair, SwapRoute } from '../integration/swap.js'
import signedBefore from './signed-before.json'
import { node, single } from './uniswap-node.js'

const token = (symbol: string): string => PINNED_TOKENS.find((entry) => entry.chainId === 1 && entry.symbol === symbol)?.contract ?? ''
const [WETH, USDC, DAI] = [token('WETH'), token('USDC'), token('DAI')]
const asset = (name: string): { standard: string, asset: string } => ({ standard: 'ETH_0_1', asset: name })
const pairOf = (from: string, to: string): SwapPair => readSwapPair(asset(from), asset(to)) as SwapPair
const PAYEE = '0x2222222222222222222222222222222222222222'
const request = (from: 'ETH' | 'DAI') => {
  const pair = pairOf(from, 'USDC')
  return { pair, route: candidateRoutes(pair).at(-1) as SwapRoute, amountOut: 1_500_000_000n, amountInMax: 505_000_000n, recipient: PAYEE, deadline: 1_800_000_240n }
}

describe('the pairs Uniswap swaps', () => {
  it('are a coin or a token into a pinned token, never an asset for itself', () => {
    for (const [from, to] of [['ETH', 'USDC'], ['DAI', 'USDC'], ['USDC', 'USDT']] as const) expect(readSwapPair(asset(from), asset(to))).toBeDefined()
    for (const [from, to] of [['USDC', 'USDC'], ['ETH', 'ETH'], ['USDT', 'USDC'], ['USDC', 'WETH'], ['WETH', 'USDC'], ['ETH', 'WETH'], ['ETH', 'SHIB'], ['SHIB', 'USDC']] as const) {
      expect(readSwapPair(asset(from), asset(to)), `${from} to ${to}`).toBeUndefined()
    }
    expect(readSwapPair({ standard: 'BTC_0_1', asset: 'BTC' }, asset('USDC'))).toBeUndefined()
    expect(readSwapPair(asset('ETH'), asset(USDC))).toBeUndefined()
  })
})

describe('the routes a quote prices', () => {
  it('are the pools of the pair at the three fees, and for two tokens the pairs of pools through the wrapped coin', () => {
    expect(candidateRoutes(pairOf('ETH', 'USDC')).map((route) => route.fees)).toEqual([[500], [3000], [10000]])
    expect(candidateRoutes(pairOf('ETH', 'USDC')).every((route) => route.tokens[0] === WETH)).toBe(true)
    const hops = candidateRoutes(pairOf('DAI', 'USDC')).filter((route) => route.tokens.length === 3)
    expect(hops.map((route) => route.fees)).toEqual([[500, 500], [500, 3000], [3000, 500], [3000, 3000]])
    expect(hops.every((route) => route.tokens[0] === DAI && route.tokens[1] === WETH && route.tokens[2] === USDC)).toBe(true)
  })

  it('takes the cheapest, keeps the fewer pools and the lower fee at an equal price, and skips a pool that does not answer', async () => {
    const coin = pairOf('ETH', 'USDC')
    expect(await priceRoutes(node((key) => key === single(WETH, USDC, 500) ? 9n : key === single(WETH, USDC, 3000) ? 7n : undefined), coin, 1n)).toEqual({ route: { tokens: [WETH, USDC], fees: [3000] }, amountIn: 7n })
    expect((await priceRoutes(node((key) => key.startsWith('single:') || key.startsWith('path:') ? 5n : undefined), pairOf('DAI', 'USDC'), 1n))?.route).toEqual({ tokens: [DAI, USDC], fees: [500] })
    expect(await priceRoutes(node(() => 0n), coin, 1n)).toBeNull()
    expect(await priceRoutes(async () => null, coin, 1n)).toBeNull()
    expect(await priceRoutes(async () => { throw new Error('down') }, coin, 1n)).toBeNull()
    expect(await priceRoutes(async () => Uint8Array.of(1, 2, 3), coin, 1n)).toBeNull()
  })

  it('is asked of QuoterV2 with the path written from the token out back to the token in', async () => {
    const hop = `path:0x${USDC.slice(2).toLowerCase()}000bb8${WETH.slice(2).toLowerCase()}0001f4${DAI.slice(2).toLowerCase()}`
    expect(`path:0x${bytesToHex(exactOutputPath([DAI, WETH, USDC], [500, 3000]))}`).toBe(hop)
    const priced = await priceRoutes(node((key) => key === hop ? 7n : undefined), pairOf('DAI', 'USDC'), 1n)
    expect(priced?.route.fees).toEqual([500, 3000])
  })

  it('allows the quote and half a percent more, rounded up', () => {
    expect(amountInMaxOf(10_000n)).toBe(10_050n)
    expect(amountInMaxOf(1n)).toBe(2n)
    expect(amountInMaxOf(5n * 10n ** 17n)).toBe(502_500_000_000_000_000n)
  })
})

describe('the payee a swap may pay', () => {
  it.each([
    ['a destination that is not an address', 'shop.eth', /not an Ethereum address/],
    ['the zero address', '0x0000000000000000000000000000000000000000', /zero address/],
    ['a token contract', USDC, /token contract/],
    ['the router\'s stand-in for the caller', '0x0000000000000000000000000000000000000001', /stand-in/],
    ['the router\'s stand-in for itself', '0x0000000000000000000000000000000000000002', /stand-in/],
    ['the router', MAINNET.router, /router cannot/],
    ['an older router', MAINNET.olderRouters[0] as string, /router cannot/]
  ])('refuses %s', (_name, destination, words) => {
    expect((readPayee(destination) as { refused: string }).refused).toMatch(words)
  })

  it('takes an address', () => {
    expect(readPayee(PAYEE)).toEqual({ address: PAYEE })
  })
})

// The bytes recorded from the swap code the browser signed with before it moved here: a swap asks the person to sign the same transactions.
describe('what a swap asks the person to sign', () => {
  const written = (tx: { to: string, value: bigint, data: Uint8Array }) => ({ to: tx.to, value: tx.value.toString(), data: bytesToHex(tx.data) })

  it('is, for Ether, one router call that wraps the cap, swaps for exactly the amount asked and unwraps the rest to the caller', () => {
    expect(written(swapCall(request('ETH')))).toEqual({ to: signedBefore.ETH.to, value: signedBefore.ETH.value, data: signedBefore.ETH.data })
    expect(transactionsOf(request('ETH')).map(written)).toEqual([written(swapCall(request('ETH')))])
  })

  it('is, for a token, an allowance to Permit2 of exactly the cap, Permit2\'s to the router until the deadline, then the router call', () => {
    const [token, permit2] = signedBefore.DAI.token && signedBefore.DAI.permit2 ? [signedBefore.DAI.token, signedBefore.DAI.permit2] : [[], []]
    expect(transactionsOf(request('DAI')).map(written)).toEqual([
      { to: token[0], value: '0', data: token[1] },
      { to: permit2[0], value: '0', data: permit2[1] },
      { to: signedBefore.DAI.to, value: '0', data: signedBefore.DAI.data }
    ])
    expect(token[1]).toContain(PERMIT2.slice(2).toLowerCase())
    expect(token[1]?.endsWith(505_000_000n.toString(16).padStart(64, '0'))).toBe(true)
  })
})
