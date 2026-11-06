import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../assets.js'
import { composeRoutes } from '../compose.js'
import { createDirectTransferFacilitator } from '../facilitators/direct-transfer.js'
import type { FacilitatorQuoter } from '../facilitator.js'
import type { AssetRef, Holding, Leg, NetworkCost, PaymentAsk, SupportedAsset } from '../types.js'
import { fundingOf } from '../network-fee.js'
import { leg, NOW, pair, quoted, quoter } from './fixtures.js'

const MAX_FEE_PER_GAS = 30_000_000_000n
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const SUPPORTED: readonly SupportedAsset[] = [{ asset: BITCOIN_ASSET, decimals: 8 }, { asset: ETH, decimals: 18 }, { asset: USDC, decimals: 6 }]
const ETHER_GAS = 26_250n * MAX_FEE_PER_GAS
const TOKEN_GAS = 87_500n * MAX_FEE_PER_GAS

const direct = (): FacilitatorQuoter => createDirectTransferFacilitator({
  now: () => NOW,
  testNetworks: () => false,
  receiptsProvable: () => true,
  ethereumChain: async () => 1,
  ethereumFees: async () => ({ maxFeePerGas: MAX_FEE_PER_GAS, maxPriorityFeePerGas: 1_000_000_000n }),
  bitcoinFeeRate: async () => 10
})

/** A swap quoter for one pair: it takes `input` of the first asset and states the network fee the leg costs. */
const swapper = (id: string, from: AssetRef, to: AssetRef, input: bigint, network: NetworkCost): FacilitatorQuoter =>
  quoter(id, [pair(from, to)], (request) => [quoted(request, { mechanism: 'swap', input, network })], ['swap'])

const askOf = (asset: AssetRef, amount: string): PaymentAsk => ({ unit: { symbol: asset.asset, decimals: 8 }, accepts: [{ asset, amount }] })
const coins = (...sats: number[]): Holding => ({ asset: BITCOIN_ASSET, balance: BigInt(sats.reduce((sum, one) => sum + one, 0)), coins: { sats, kind: 'p2wpkh' } })
const gas = (amount: bigint): NetworkCost => ({ kind: 'gas', asset: ETH, amount })
const legsOf = (result: Awaited<ReturnType<typeof composeRoutes>>): string[] => result.routes.map((route) => route.legs.map((leg) => `${leg.from.asset}>${leg.to.asset}`).join(' '))

async function plan (holdings: readonly Holding[], ask: PaymentAsk, quoters: readonly FacilitatorQuoter[]) {
  return await composeRoutes({ ask, holdings, quoters, supported: SUPPORTED, now: NOW })
}

describe('every leg of a route is paid its network fee in its own asset', () => {
  const bitcoinIn = swapper('swap', BITCOIN_ASSET, ETH, 100_000n, { kind: 'bitcoin', rate: 10 })

  describe('a swap into Ether and then a payment of that Ether', () => {
    const ask = askOf(ETH, '0.002')

    it('is not offered to a holder of Bitcoin and no Ether, whose second leg could not pay its gas', async () => {
      expect(legsOf(await plan([coins(1_000_000)], ask, [direct(), bitcoinIn]))).not.toContain('BTC>ETH ETH>ETH')
    })

    it('is offered once the Ether for the second leg is held, and not a wei less', async () => {
      const enough = await plan([coins(1_000_000), { asset: ETH, balance: ETHER_GAS }], ask, [direct(), bitcoinIn])
      expect(legsOf(enough)).toContain('BTC>ETH ETH>ETH')
      const short = await plan([coins(1_000_000), { asset: ETH, balance: ETHER_GAS - 1n }], ask, [direct(), bitcoinIn])
      expect(legsOf(short)).not.toContain('BTC>ETH ETH>ETH')
    })
  })

  describe('a swap into a token and then a payment of that token', () => {
    it('needs the gas of the token transfer in Ether', async () => {
      const ask = askOf(USDC, '25')
      const swap = swapper('swap', BITCOIN_ASSET, USDC, 100_000n, { kind: 'bitcoin', rate: 10 })
      expect(legsOf(await plan([coins(1_000_000)], ask, [direct(), swap]))).not.toContain('BTC>USDC USDC>USDC')
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: TOKEN_GAS }], ask, [direct(), swap]))).toContain('BTC>USDC USDC>USDC')
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: TOKEN_GAS - 1n }], ask, [direct(), swap]))).not.toContain('BTC>USDC USDC>USDC')
    })
  })

  describe('a route of three legs', () => {
    const ask = askOf(ETH, '0.002')
    const middle = 500_000_000_000_000n
    const quoters = (): FacilitatorQuoter[] => [direct(), swapper('first', BITCOIN_ASSET, USDC, 100_000n, { kind: 'bitcoin', rate: 10 }), swapper('second', USDC, ETH, 30_000_000n, gas(middle))]

    it('needs the gas of its second and its third leg together', async () => {
      const both = middle + ETHER_GAS
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: both }], ask, quoters()))).toContain('BTC>USDC USDC>ETH ETH>ETH')
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: both - 1n }], ask, quoters()))).not.toContain('BTC>USDC USDC>ETH ETH>ETH')
    })

    it('is not offered on the gas of its last leg alone', async () => {
      expect(legsOf(await plan([coins(1_000_000), { asset: ETH, balance: ETHER_GAS }], ask, quoters()))).not.toContain('BTC>USDC USDC>ETH ETH>ETH')
    })
  })

  describe('a route whose first leg is paid in the asset that pays later gas', () => {
    const ask = askOf(USDC, '25')
    const input = 2_000_000_000_000_000n
    const swap = swapper('swap', ETH, USDC, input, gas(40_000_000_000_000n))
    const second = TOKEN_GAS

    it('needs the first leg\'s input and every leg\'s gas from the one holding', async () => {
      const total = input + 40_000_000_000_000n + second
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
  })
})

describe('what a route is short of', () => {
  const swap = leg({ from: BITCOIN_ASSET, to: ETH, input: 100_000n, network: { kind: 'bitcoin', rate: 10 } })
  const payment = leg({ from: ETH, to: ETH, mechanism: 'transfer', input: 10n, network: gas(500n) })
  const holdings = (ether: bigint): Holding[] => [coins(1_000_000), { asset: ETH, balance: ether }]

  it('names the asset a later leg is paid its fee in, and not the asset the route starts from', () => {
    expect(fundingOf([swap, payment], [coins(1_000_000)])).toEqual({ kind: 'fee', feeAsset: ETH })
    expect(fundingOf([swap, payment], holdings(499n))).toEqual({ kind: 'fee', feeAsset: ETH })
    expect(fundingOf([swap, payment], holdings(500n))).toEqual({ kind: 'funded' })
  })

  it('names the Bitcoin of a later Bitcoin leg', () => {
    const toBitcoin = leg({ from: ETH, to: BITCOIN_ASSET, input: 10n, network: gas(1n) })
    const pays = leg({ from: BITCOIN_ASSET, to: BITCOIN_ASSET, mechanism: 'transfer', input: 50_000n, network: { kind: 'bitcoin', rate: 10 } })
    expect(fundingOf([toBitcoin, pays], [{ asset: ETH, balance: 100n }])).toEqual({ kind: 'fee', feeAsset: BITCOIN_ASSET })
    expect(fundingOf([toBitcoin, pays], [{ asset: ETH, balance: 100n }, coins(100_000)])).toEqual({ kind: 'funded' })
  })

  it('is short, not fee-short, when the holding does not cover the first leg\'s input', () => {
    expect(fundingOf([swap, payment], [coins(99_999)])).toEqual({ kind: 'short' })
  })
})

describe('a route priced again once the payee is known', () => {
  const amount = 500_000_000_000_000_000n
  const ask = askOf(ETH, '0.5')
  const holding: Holding = { asset: ETH, balance: amount + ETHER_GAS }
  const compose = async (priced: NonNullable<Parameters<typeof composeRoutes>[0]['priced']> | undefined, holdings: readonly Holding[] = [holding]) =>
    await composeRoutes({ ask, holdings, quoters: [direct()], supported: SUPPORTED, now: NOW, ...(priced === undefined ? {} : { priced }) })
  const dearer = async (legs: readonly Leg[]): Promise<readonly Leg[]> => legs.map((one) => ({ ...one, network: { kind: 'gas' as const, asset: ETH, amount: ETHER_GAS + 1n } }))

  it('keeps a route the new price still covers, and drops one it does not, naming the fee', async () => {
    expect((await compose(undefined)).routes).toHaveLength(1)
    expect((await compose(async (legs) => legs)).routes).toHaveLength(1)
    const result = await compose(dearer)
    expect(result.routes).toEqual([])
    expect(result.feeShort).toEqual([{ asset: ETH, feeAsset: ETH }])
  })

  it('drops a route whose price could not be read, and one whose read threw, without naming a fee', async () => {
    for (const priced of [async () => null, async () => { throw new Error('the node did not answer') }]) {
      const result = await compose(priced)
      expect(result.routes).toEqual([])
      expect(result.feeShort).toEqual([])
    }
  })

  it('asks only about routes the holding covers on the quote\'s own statement', async () => {
    const asked: number[] = []
    await compose(async (legs) => { asked.push(legs.length); return legs }, [{ asset: ETH, balance: amount }])
    expect(asked).toEqual([])
    await compose(async (legs) => { asked.push(legs.length); return legs })
    expect(asked).toEqual([1])
  })
})
