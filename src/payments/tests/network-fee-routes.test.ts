import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../assets.js'
import { composeRoutes } from '../compose.js'
import { transferFacilitator } from '../../packages/wallet/transfer/tests/transfer-facilitator.js'
import type { FacilitatorQuoter } from '../facilitator.js'
import type { AssetRef, Holding, NetworkCost, PaymentAsk, SupportedAsset } from '../types.js'
import { LATER_LEG_FEE_MARGIN_PERCENT } from '../fees.js'
import { coinsAt, heldCoins, mostHeldAt } from '../../packages/wallet/btc/money/tests/held-coins.js'
import { fundingOf, reachesOf, reachKey } from '../network-fee.js'
import { leg, NOW, pair, quoted, quoter } from './fixtures.js'

const MAX_FEE_PER_GAS = 30_000_000_000n
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const SUPPORTED: readonly SupportedAsset[] = [{ asset: BITCOIN_ASSET, decimals: 8 }, { asset: ETH, decimals: 18 }, { asset: USDC, decimals: 6 }]
// The most gas the executor signs for a transfer: 26,250 to an account (a plain transfer is estimated at 21,000, and a quarter more is signed), up to 150,000 to a contract or for a token.
const ETHER_GAS = 26_250n * MAX_FEE_PER_GAS
const CONTRACT_GAS = 150_000n * MAX_FEE_PER_GAS
const TOKEN_GAS = 150_000n * MAX_FEE_PER_GAS
/** What a leg after the first is reserved: the gas read at the plan and the margin for a rise before its turn, rounded up. */
const later = (gas: bigint): bigint => (gas * (100n + LATER_LEG_FEE_MARGIN_PERCENT) + 99n) / 100n
const LATER_ETHER_GAS = later(ETHER_GAS)
const LATER_TOKEN_GAS = later(TOKEN_GAS)

/** The node the Crypto prices a payment at answers the rate the quotes here are made at. */
const mostHeld = mostHeldAt(10)

const direct = (over: { readonly rate?: number | null, readonly fees?: { maxFeePerGas: bigint, maxPriorityFeePerGas: bigint } | null } = {}): FacilitatorQuoter => transferFacilitator({
  now: () => NOW,
  testNetworks: () => false,
  receiptsProvable: () => true,
  ethereumChain: async () => 1,
  ethereumFees: async () => over.fees === undefined ? { maxFeePerGas: MAX_FEE_PER_GAS, maxPriorityFeePerGas: 1_000_000_000n } : over.fees,
  bitcoinFeeRate: async () => over.rate === undefined ? 10 : over.rate
})

/** A swap quoter for one pair: it takes `input` of the first asset and states the network fee the leg costs. */
const swapper = (id: string, from: AssetRef, to: AssetRef, input: bigint, network: NetworkCost): FacilitatorQuoter =>
  quoter(id, [pair(from, to)], (request) => [quoted(request, { mechanism: 'swap', input, network })], ['swap'])

const askOf = (asset: AssetRef, amount: string): PaymentAsk => ({ unit: { symbol: asset.asset, decimals: 8 }, accepts: [{ asset, amount }] })
const coins = (...sats: number[]): Holding => heldCoins(sats)
const gas = (amount: bigint): NetworkCost => ({ kind: 'gas', asset: ETH, amount })
const legsOf = (result: Awaited<ReturnType<typeof composeRoutes>>): string[] => result.routes.map((route) => route.legs.map((leg) => `${leg.from.asset}>${leg.to.asset}`).join(' '))

// The payee of these asks is a plain account unless a test says otherwise.
async function plan (holdings: readonly Holding[], ask: PaymentAsk, quoters: readonly FacilitatorQuoter[]) {
  return await composeRoutes({ ask, holdings, quoters, supported: SUPPORTED, now: NOW, payeeHasCode: async () => false, most: mostHeld })
}

describe('every leg of a route is paid its network fee in its own asset', () => {
  const bitcoinIn = swapper('swap', BITCOIN_ASSET, ETH, 100_000n, coinsAt(10))

  describe('a swap into Ether and then a payment of that Ether', () => {
    const ask = askOf(ETH, '0.002')

    it('is not offered to a holder of Bitcoin and no Ether, whose second leg could not pay its gas', async () => {
      expect(legsOf(await plan([coins(1_000_000)], ask, [direct(), bitcoinIn]))).not.toContain('BTC>ETH ETH>ETH')
    })

    it('is offered once the Ether for the second leg is held with the margin a later leg is reserved at, and not a wei less', async () => {
      const enough = await plan([coins(1_000_000), { asset: ETH, balance: LATER_ETHER_GAS }], ask, [direct(), bitcoinIn])
      expect(legsOf(enough)).toContain('BTC>ETH ETH>ETH')
      const short = await plan([coins(1_000_000), { asset: ETH, balance: LATER_ETHER_GAS - 1n }], ask, [direct(), bitcoinIn])
      expect(legsOf(short)).not.toContain('BTC>ETH ETH>ETH')
    })

    it('is not offered on the gas as read at the plan alone: the fee may rise before the second leg, which comes after the funds have moved', async () => {
      const unmargined = await plan([coins(1_000_000), { asset: ETH, balance: ETHER_GAS }], ask, [direct(), bitcoinIn])
      expect(legsOf(unmargined)).not.toContain('BTC>ETH ETH>ETH')
      // The same payment as a route of one leg is not reserved above the plan: a first leg is refused before anything has moved.
      expect(legsOf(await plan([{ asset: ETH, balance: 10n ** 18n }], askOf(ETH, '0.5'), [direct()]))).toEqual(['ETH>ETH'])
    })
  })

  describe('a swap into a token and then a payment of that token', () => {
    it('needs the gas of the token transfer in Ether', async () => {
      const ask = askOf(USDC, '25')
      const swap = swapper('swap', BITCOIN_ASSET, USDC, 100_000n, coinsAt(10))
      expect(legsOf(await plan([coins(1_000_000)], ask, [direct(), swap]))).not.toContain('BTC>USDC USDC>USDC')
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: LATER_TOKEN_GAS }], ask, [direct(), swap]))).toContain('BTC>USDC USDC>USDC')
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: LATER_TOKEN_GAS - 1n }], ask, [direct(), swap]))).not.toContain('BTC>USDC USDC>USDC')
    })
  })

  describe('a route of three legs', () => {
    const ask = askOf(ETH, '0.002')
    const middle = 500_000_000_000_000n
    const quoters = (): FacilitatorQuoter[] => [direct(), swapper('first', BITCOIN_ASSET, USDC, 100_000n, coinsAt(10)), swapper('second', USDC, ETH, 30_000_000n, gas(middle))]

    it('needs the gas of its second and its third leg together, each with the margin of a later leg', async () => {
      const both = later(middle) + LATER_ETHER_GAS
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: both }], ask, quoters()))).toContain('BTC>USDC USDC>ETH ETH>ETH')
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: both - 1n }], ask, quoters()))).not.toContain('BTC>USDC USDC>ETH ETH>ETH')
    })

    it('is not offered on the gas of its last leg alone', async () => {
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: LATER_ETHER_GAS }], ask, quoters()))).not.toContain('BTC>USDC USDC>ETH ETH>ETH')
    })
  })

  describe('a route whose first leg is paid in the asset that pays later gas', () => {
    const ask = askOf(USDC, '25')
    const input = 2_000_000_000_000_000n
    const swap = swapper('swap', ETH, USDC, input, gas(40_000_000_000_000n))
    const second = TOKEN_GAS

    it('needs the first leg\'s input, the first leg\'s gas and every later leg\'s gas with its margin from the one holding', async () => {
      const total = input + 40_000_000_000_000n + later(second)
      expect(legsOf(await plan([{ asset: ETH, balance: total }], ask, [direct(), swap]))).toContain('ETH>USDC USDC>USDC')
      expect(legsOf(await plan([{ asset: ETH, balance: total - 1n }], ask, [direct(), swap]))).not.toContain('ETH>USDC USDC>USDC')
    })
  })

  describe('a payment in Bitcoin that follows a swap into Bitcoin', () => {
    const ask = askOf(BITCOIN_ASSET, '0.0005')
    const toBitcoin = swapper('swap', ETH, BITCOIN_ASSET, 10n ** 16n, gas(1_000_000_000_000n))

    it('needs Bitcoin beside the amount the swap brings, for the fee of the payment', async () => {
      expect(legsOf(await plan([{ asset: ETH, balance: 10n ** 17n }], ask, [direct(), toBitcoin]))).not.toContain('ETH>BTC BTC>BTC')
      const some = await plan([{ asset: ETH, balance: 10n ** 17n }, coins(100_000)], ask, [direct(), toBitcoin])
      expect(legsOf(some)).toContain('ETH>BTC BTC>BTC')
    })

    it('prices that Bitcoin from the coins, not the balance: coins too small to pay for their own spend do not cover the fee', async () => {
      // The payment is built after the swap, so it is priced at 30 sat/vB, the 20 read with the margin of a later leg. A native segwit input costs 2,040 sat to spend at that rate, so a coin
      // of 1,300 is worth less than it costs and a build leaves it out; the same 7,800 sat in one coin pays.
      const rich = { asset: ETH, balance: 10n ** 17n }
      const quoters = [direct({ rate: 20 }), toBitcoin]
      const dust = await plan([rich, coins(1_300, 1_300, 1_300, 1_300, 1_300, 1_300)], ask, quoters)
      expect(legsOf(dust)).toEqual(['ETH>BTC'])
      expect(legsOf(await plan([rich, coins(7_800)], ask, quoters))).toContain('ETH>BTC BTC>BTC')
    })
  })
})

describe('what a route is short of', () => {
  const swap = leg({ from: BITCOIN_ASSET, to: ETH, input: 100_000n, network: coinsAt(10) })
  const payment = leg({ from: ETH, to: ETH, mechanism: 'transfer', input: 10n, network: gas(500n) })
  const holdings = (ether: bigint): Holding[] => [coins(1_000_000), { asset: ETH, balance: ether }]

  /** The funding of a route, with the Crypto's answers to what the plan asks of it. */
  const funded = async (legs: Parameters<typeof fundingOf>[0], held: readonly Holding[]): Promise<ReturnType<typeof fundingOf>> => {
    const answers = await Promise.all([...reachesOf([legs], held).values()].map(async (asked) => [reachKey(asked), await mostHeld(asked) ?? 0n] as const))
    return fundingOf(legs, held, new Map(answers))
  }

  it('names the asset a later leg is paid its fee in, and not the asset the route starts from', async () => {
    expect(await funded([swap, payment], [coins(1_000_000)])).toEqual({ kind: 'fee', feeAsset: ETH })
    expect(await funded([swap, payment], holdings(later(500n) - 1n))).toEqual({ kind: 'fee', feeAsset: ETH })
    expect(await funded([swap, payment], holdings(later(500n)))).toEqual({ kind: 'funded' })
  })

  it('names the Bitcoin of a later Bitcoin leg', async () => {
    const toBitcoin = leg({ from: ETH, to: BITCOIN_ASSET, input: 10n, network: gas(1n) })
    const pays = leg({ from: BITCOIN_ASSET, to: BITCOIN_ASSET, mechanism: 'transfer', input: 50_000n, network: coinsAt(10) })
    expect(await funded([toBitcoin, pays], [{ asset: ETH, balance: 100n }])).toEqual({ kind: 'fee', feeAsset: BITCOIN_ASSET })
    expect(await funded([toBitcoin, pays], [{ asset: ETH, balance: 100n }, coins(100_000)])).toEqual({ kind: 'funded' })
  })

  it('is short, not fee-short, when the holding does not cover the first leg\'s input', async () => {
    expect(await funded([swap, payment], [coins(99_999)])).toEqual({ kind: 'short' })
  })
})

describe('what a plan asks the Crypto of a coin', () => {
  const ask = askOf(BITCOIN_ASSET, '0.0005')
  const toBitcoin = swapper('swap', ETH, BITCOIN_ASSET, 10n ** 16n, gas(1_000_000_000_000n))
  const compose = async (most: Parameters<typeof composeRoutes>[0]['most'], holdings: readonly Holding[], quoters: readonly FacilitatorQuoter[] = [direct()]) =>
    await composeRoutes({ ask, holdings, quoters, supported: SUPPORTED, now: NOW, payeeHasCode: async () => false, ...(most === undefined ? {} : { most }) })

  it('is each question once, a later payment with what the leg before it delivers', async () => {
    const asked: string[] = []
    const held = coins(1_000_000)
    const twice = { ...direct(), id: 'twice' }
    await compose(async (reach) => { asked.push(reachKey(reach)); return await mostHeld(reach) }, [held, { asset: ETH, balance: 10n ** 17n }], [direct(), twice, toBitcoin])
    expect(asked.sort()).toEqual(['BTC_0_1:BTC|||', 'BTC_0_1:BTC|||50000'])
    expect(reachKey({ asset: BITCOIN_ASSET, sources: [], feeRate: 10, memoBytes: 3, arriving: 5n })).toBe('BTC_0_1:BTC|10|3|5')
  })

  it('is nothing when the holding does not start the route', async () => {
    const asked: string[] = []
    await compose(async (reach) => { asked.push(reachKey(reach)); return await mostHeld(reach) }, [coins(49_999)])
    expect(asked).toEqual([])
  })

  it.each<[string, Parameters<typeof composeRoutes>[0]['most']]>([
    ['answers nothing', async () => await Promise.resolve(undefined)],
    ['fails', async () => { throw new Error('stopped') }],
    ['is not there', undefined]
  ])('leaves the route out as one whose fee could not be read when the Crypto %s, and never offers it on a guess', async (_name, most) => {
    const result = await compose(most, [coins(1_000_000)])
    expect(result.routes).toEqual([])
    expect(result.unpriced).toEqual(['fee-unreadable'])
    expect(result.feeShort).toEqual([])
  })
})

describe('a route to a payee that may be a contract', () => {
  const amount = 500_000_000_000_000_000n
  const ask = askOf(ETH, '0.5')
  type Hook = Parameters<typeof composeRoutes>[0]['payeeHasCode']
  type Cost = NonNullable<Parameters<typeof composeRoutes>[0]['payeeCost']>
  const compose = async (payeeHasCode: Hook, balance: bigint, quoters: readonly FacilitatorQuoter[] = [direct()], extra: readonly Holding[] = [], payeeCost: Cost = async () => CONTRACT_GAS) =>
    await composeRoutes({ ask, holdings: [{ asset: ETH, balance }, ...extra], quoters, supported: SUPPORTED, now: NOW, most: mostHeld, payeeCost, ...(payeeHasCode === undefined ? {} : { payeeHasCode }) })

  it('reserves the plain transfer for an account and the cap for a contract, to the wei', async () => {
    const account = async () => false
    expect((await compose(account, amount + ETHER_GAS)).routes).toHaveLength(1)
    const short = await compose(account, amount + ETHER_GAS - 1n)
    expect(short.routes).toEqual([])
    expect(short.feeShort).toEqual([{ asset: ETH, feeAsset: ETH }])
    const contract = async () => true
    expect((await compose(contract, amount + CONTRACT_GAS)).routes).toHaveLength(1)
    expect((await compose(contract, amount + CONTRACT_GAS - 1n)).routes).toEqual([])
  })

  it('reserves the cap, and still offers a route of one leg, when the code at the payee cannot be read', async () => {
    for (const hook of [async () => null, async () => { throw new Error('the node did not answer') }, undefined] satisfies Hook[]) {
      expect((await compose(hook, amount + CONTRACT_GAS)).routes).toHaveLength(1)
      expect((await compose(hook, amount + CONTRACT_GAS - 1n)).routes).toEqual([])
    }
  })

  it('asks what it costs to pay that payee only when it is, or may be, a contract, and offers nothing at a cost nobody says', async () => {
    const asked: unknown[] = []
    const cost: Cost = async (asset) => { asked.push(asset); return CONTRACT_GAS }
    await compose(async () => false, amount + CONTRACT_GAS, undefined, undefined, cost)
    expect(asked).toEqual([])
    await compose(async () => true, amount + CONTRACT_GAS, undefined, undefined, cost)
    expect(asked).toEqual([ETH])
    for (const silent of [async () => undefined, async () => { throw new Error('down') }] satisfies Cost[]) {
      const result = await compose(async () => true, amount + CONTRACT_GAS, undefined, undefined, silent)
      expect(result.routes).toEqual([])
      expect(result.unpriced).toEqual(['fee-unreadable'])
    }
  })

  it('gives the planned leg one figure, whichever payee it was priced for', async () => {
    const [route] = (await compose(async () => true, amount + CONTRACT_GAS)).routes
    expect(route?.legs[0]?.network).toEqual({ kind: 'gas', asset: ETH, amount: CONTRACT_GAS })
  })

  it('asks only about the payee of a route the holding covers, once, and about nothing but the asset it is paid in', async () => {
    const asked: unknown[][] = []
    const hook: Hook = async (...args) => { asked.push(args); return false }
    await compose(hook, amount)
    expect(asked).toEqual([])
    const toEther = swapper('swap', BITCOIN_ASSET, ETH, 100_000n, coinsAt(10))
    const both = await compose(hook, amount + ETHER_GAS, [direct(), toEther], [coins(1_000_000)])
    expect(legsOf(both).sort()).toEqual(['BTC>ETH', 'BTC>ETH ETH>ETH', 'ETH>ETH'])
    expect(asked).toHaveLength(1)
    expect(asked[0]?.[0]).toEqual(ETH)
  })

  describe('of several legs', () => {
    const toEther = swapper('swap', BITCOIN_ASSET, ETH, 100_000n, coinsAt(10))
    const route = 'BTC>ETH ETH>ETH'

    it('is offered to an account, whose receive costs what a plain transfer does', async () => {
      const result = await compose(async () => false, LATER_ETHER_GAS, [direct(), toEther], [coins(1_000_000)])
      expect(legsOf(result)).toContain(route)
      expect(result.unpriced).toEqual([])
    })

    it('is not offered to a contract, which could revert or ask for more gas once the funds have moved, and says why', async () => {
      const result = await compose(async () => true, 10n ** 18n, [direct(), toEther], [coins(1_000_000)])
      expect(legsOf(result)).not.toContain(route)
      expect(result.unpriced).toEqual(['payee-contract'])
    })

    it('is not offered when the payee cannot be told from a contract, and says why', async () => {
      for (const hook of [async () => null, async () => { throw new Error('down') }, undefined] satisfies Hook[]) {
        const result = await compose(hook, 10n ** 18n, [direct(), toEther], [coins(1_000_000)])
        expect(legsOf(result)).not.toContain(route)
        expect(result.unpriced).toEqual(['payee-unreadable'])
      }
    })
  })
})

describe('a network fee that cannot be read', () => {
  it('leaves no route and says that, with the holding left out of it', async () => {
    const holdings: Holding[] = [{ asset: ETH, balance: 10n ** 18n }]
    for (const fees of [null, { maxFeePerGas: 10n ** 30n, maxPriorityFeePerGas: 1n }]) {
      const result = await composeRoutes({ ask: askOf(ETH, '0.5'), holdings, quoters: [direct({ fees })], supported: SUPPORTED, now: NOW, payeeHasCode: async () => false })
      expect(result.routes).toEqual([])
      expect(result.unpriced).toEqual(['fee-unreadable'])
      expect(result.feeShort).toEqual([])
      expect(result.dropped['fee-unreadable']).toBe(1)
      expect(result.dropped['quoter-failed']).toBe(0)
    }
  })

  it('does not say so when what is held is short for the very ways whose fee could not be read: nothing it holds can pay, whatever the fee is', async () => {
    // 0.01 Ether is held and 0.5 is asked, and no Bitcoin is held: the Bitcoin fee that cannot be read changes nothing.
    const ask: PaymentAsk = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: ETH, amount: '0.5' }, { asset: BITCOIN_ASSET, amount: '0.0005' }] }
    const result = await composeRoutes({ ask, holdings: [{ asset: ETH, balance: 10n ** 16n }], quoters: [direct({ rate: null })], supported: SUPPORTED, now: NOW, payeeHasCode: async () => false })
    expect(result.routes).toEqual([])
    expect(result.unpriced).toEqual([])
    expect(result.dropped['fee-unreadable']).toBe(1)
    // Held Bitcoin that the unreadable fee leaves unpriced is the reason, and is said.
    const held = await composeRoutes({ ask, holdings: [{ asset: ETH, balance: 10n ** 16n }, coins(1_000_000)], quoters: [direct({ rate: null })], supported: SUPPORTED, now: NOW, payeeHasCode: async () => false })
    expect(held.unpriced).toEqual(['fee-unreadable'])
    // Held Bitcoin too small for the amount itself is short, whatever the fee.
    const little = await composeRoutes({ ask, holdings: [coins(10_000)], quoters: [direct({ rate: null })], supported: SUPPORTED, now: NOW, payeeHasCode: async () => false })
    expect(little.unpriced).toEqual([])
  })

  it('is told apart from a quoter that failed', async () => {
    const broken = quoter('broken', [pair(ETH, ETH)], () => { throw new Error('down') }, ['transfer'])
    const result = await composeRoutes({ ask: askOf(ETH, '0.5'), holdings: [{ asset: ETH, balance: 10n ** 18n }], quoters: [broken], supported: SUPPORTED, now: NOW })
    expect(result.unpriced).toEqual([])
    expect(result.dropped['quoter-failed']).toBe(1)
  })
})
