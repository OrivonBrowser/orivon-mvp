import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, directSupportedAssets, ethereumAsset } from '../assets.js'
import { composeRoutes } from '../compose.js'
import { transferFacilitator } from '../../packages/wallet/transfer/tests/transfer-facilitator.js'
import type { TransferReads } from '../../packages/wallet/transfer/tests/transfer-facilitator.js'
import { heldCoins, mostHeldAt } from '../../packages/wallet/btc/money/tests/held-coins.js'
import { fundingOf } from '../network-fee.js'
import type { AssetRef, Holding, Leg, PaymentAsk } from '../types.js'
import { BTC, pair, quoted, quoter } from './fixtures.js'

const NOW = 1_800_000_000_000
const SUPPORTED = directSupportedAssets(false)
const MAX_FEE_PER_GAS = 30_000_000_000n
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')

function facilitator (over: Partial<TransferReads> = {}) {
  return transferFacilitator({
    now: () => NOW,
    testNetworks: () => false,
    receiptsProvable: () => true,
    ethereumChain: async () => 1,
    ethereumFees: async () => ({ maxFeePerGas: MAX_FEE_PER_GAS, maxPriorityFeePerGas: 1_000_000_000n }),
    bitcoinFeeRate: async () => 10,
    ...over
  })
}

const askOf = (asset: AssetRef, amount: string, symbol = asset.asset): PaymentAsk => ({ unit: { symbol, decimals: 8 }, accepts: [{ asset, amount }] })
const bitcoinAsk = (amount: string): PaymentAsk => askOf(BITCOIN_ASSET, amount)

/** The payee is a plain account unless a test says otherwise. */
async function plan (holdings: readonly Holding[], ask: PaymentAsk, over: Partial<TransferReads> = {}, payeeHasCode: boolean | null = false) {
  return await composeRoutes({ ask, holdings, quoters: [facilitator(over)], supported: SUPPORTED, now: NOW, payeeHasCode: async () => payeeHasCode, payeeCost: async () => 150_000n * MAX_FEE_PER_GAS, most: async (asked) => await mostHeldAt(await over.bitcoinFeeRate?.() ?? 10)(asked) })
}

const sats = (balance: bigint, coins: readonly number[] = [Number(balance)]): Holding => heldCoins(coins)

describe('a route is offered only when the holding also covers the network fee', () => {
  it('plans no Bitcoin route for a payment of the whole holding', async () => {
    const result = await plan([sats(50_000n)], bitcoinAsk('0.0005'))
    expect(result.routes).toEqual([])
  })

  describe('Bitcoin', () => {
    // An input of a native segwit address is 68 virtual bytes, the transaction's frame 11, and the payee priced at the largest output, 43.
    const ONE_INPUT_FEE = (11n + 43n + 68n) * 10n

    it('offers a payment at the holding less the fee, and none a satoshi under it', async () => {
      const amount = 50_000n
      expect((await plan([sats(amount + ONE_INPUT_FEE)], bitcoinAsk('0.0005'))).routes).toHaveLength(1)
      expect((await plan([sats(amount + ONE_INPUT_FEE - 1n)], bitcoinAsk('0.0005'))).routes).toEqual([])
    })

    it('prices the inputs the payment would take, not one coin of the whole balance', async () => {
      const crumbs = new Array<number>(60).fill(1_000)
      const result = await plan([sats(60_000n, crumbs)], bitcoinAsk('0.0005'))
      expect(result.routes).toEqual([])
      expect(result.feeShort).toEqual([{ asset: BITCOIN_ASSET, feeAsset: BITCOIN_ASSET }])
      const whole = await plan([sats(60_000n, [60_000])], bitcoinAsk('0.0005'))
      expect(whole.routes).toHaveLength(1)
    })

    it('prices at the rate rounded up to a whole satoshi per virtual byte, as the quote does', async () => {
      const amount = 50_000n
      const dear = (11n + 43n + 68n) * 11n
      const over = { bitcoinFeeRate: async () => 10.2 }
      expect((await plan([sats(amount + dear)], bitcoinAsk('0.0005'), over)).routes).toHaveLength(1)
      expect((await plan([sats(amount + dear - 1n)], bitcoinAsk('0.0005'), over)).routes).toEqual([])
    })

    it('offers nothing when the holding is over the amount by less than the fee', async () => {
      const result = await plan([sats(51_000n)], bitcoinAsk('0.0005'))
      expect(result.routes).toEqual([])
    })
  })

  describe('Ether', () => {
    // The executor signs with a quarter more than the 21,000 gas of a plain transfer to an account, at the fee cap, and needs that on top of the amount.
    const RESERVE = 26_250n * MAX_FEE_PER_GAS
    const amount = 500_000_000_000_000_000n

    it('offers an amount at the holding less the gas, and none a wei under it', async () => {
      const ask = askOf(ETH, '0.5', 'ETH')
      expect((await plan([{ asset: ETH, balance: amount + RESERVE }], ask)).routes).toHaveLength(1)
      const short = await plan([{ asset: ETH, balance: amount + RESERVE - 1n }], ask)
      expect(short.routes).toEqual([])
      expect(short.feeShort).toEqual([{ asset: ETH, feeAsset: ETH }])
    })

    it('says nothing of the fee when the holding does not cover the amount itself', async () => {
      const result = await plan([{ asset: ETH, balance: amount - 1n }], askOf(ETH, '0.5', 'ETH'))
      expect(result.routes).toEqual([])
      expect(result.feeShort).toEqual([])
    })
  })

  describe('a token, whose gas is paid in Ether', () => {
    // The most the executor signs for a transfer of a token, at the fee cap.
    const RESERVE = 150_000n * MAX_FEE_PER_GAS
    const ask = askOf(USDC, '25', 'USD')
    const usdc = 25_000_000n

    it('is not offered to a holder of the token with no Ether', async () => {
      const result = await plan([{ asset: USDC, balance: 10n * usdc }], ask)
      expect(result.routes).toEqual([])
      expect(result.feeShort).toEqual([{ asset: USDC, feeAsset: ETH }])
    })

    it('is offered at the Ether the gas needs, and not a wei under it, and the Ether is not asked for the token', async () => {
      expect((await plan([{ asset: USDC, balance: usdc }, { asset: ETH, balance: RESERVE }], ask)).routes).toHaveLength(1)
      expect((await plan([{ asset: USDC, balance: usdc }, { asset: ETH, balance: RESERVE - 1n }], ask)).routes).toEqual([])
    })
  })

  describe('what a sheet is told', () => {
    it('lists the assets whose routes were held back for the fee alone, and not those that were offered', async () => {
      const result = await composeRoutes({
        ask: { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: ETH, amount: '0.5' }, { asset: USDC, amount: '25' }] },
        holdings: [{ asset: ETH, balance: 500_000_000_000_000_000n }, { asset: USDC, balance: 25_000_000n }],
        quoters: [facilitator()],
        supported: SUPPORTED,
        now: NOW,
        most: mostHeldAt(10)
      })
      // The Ether covers its amount and not the gas on top of it; the token's gas comes out of that Ether.
      expect(result.routes.map((route) => route.legs[0]?.from)).toEqual([USDC])
      expect(result.feeShort).toEqual([{ asset: ETH, feeAsset: ETH }])
    })

    it('leaves an asset out when another route from it is offered', async () => {
      const result = await composeRoutes({
        ask: bitcoinAsk('0.0005'),
        holdings: [sats(50_000n)],
        quoters: [facilitator(), quoter('plain', [pair(BTC, BTC)], (request) => [quoted(request, { mechanism: 'transfer', input: request.amount })])],
        supported: SUPPORTED,
        now: NOW,
        most: mostHeldAt(10)
      })
      expect(result.routes.map((route) => route.legs[0]?.facilitator)).toEqual(['plain'])
      expect(result.feeShort).toEqual([])
    })
  })
})

describe('a leg that states no network fee keeps the rule of the input alone', () => {
  const leg = (network: Leg['network']): Leg => ({
    from: ETH, to: ETH, mechanism: 'transfer', input: 100n, output: 100n, fee: { asset: ETH, amount: 50n }, expiresAt: NOW + 1, duration: { expected: 1, worst: 1 },
    custody: 'none', ifItFails: '', facilitator: 'x', provider: 'x', score: 'not-rated', inputs: { custody: 'none', timelockBlocks: null, whoCanStop: ['nobody'] },
    ...(network === undefined ? {} : { network })
  })

  it('is funded at the input, whatever its fee says', () => {
    expect(fundingOf([leg(undefined)], [{ asset: ETH, balance: 100n }])).toEqual({ kind: 'funded' })
  })

  it('is held back for the fee when the leg states one the holding does not also cover', () => {
    const stated = leg({ kind: 'gas', asset: ETH, amount: 50n })
    expect(fundingOf([stated], [{ asset: ETH, balance: 149n }])).toEqual({ kind: 'fee', feeAsset: ETH })
    expect(fundingOf([stated], [{ asset: ETH, balance: 150n }])).toEqual({ kind: 'funded' })
    expect(fundingOf([stated], [{ asset: ETH, balance: 99n }])).toEqual({ kind: 'short' })
  })
})
