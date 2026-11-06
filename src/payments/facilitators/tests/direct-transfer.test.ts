import { describe, expect, it, vi } from 'vitest'
import { checkQuotedLeg } from '../../check-quote.js'
import { composeRoutes } from '../../compose.js'
import type { Leg, LegRequest } from '../../types.js'
import { BITCOIN_ASSET, directSupportedAssets, ethereumAsset, readDirectAsset } from '../../assets.js'
import { btcFeeOf, ethFeeOf, ETHER_TRANSFER_GAS, MAX_BTC_FEE_RATE, MAX_ETH_FEE_PER_GAS, TOKEN_TRANSFER_GAS_ESTIMATE, TOKEN_TRANSFER_GAS_LIMIT } from '../../fees.js'
import { changesOnPrepare } from '../../facilitator.js'
import { encodeTransfer } from '../../../wallet/eth/eth-token-calls.js'
import { DIRECT_TRANSFER_ID, DIRECT_TRANSFER_ORIGIN, DirectTransferRefusal, QUOTE_LIFETIME_MS, createDirectTransferFacilitator } from '../direct-transfer.js'
import type { DirectTransferDeps } from '../direct-transfer.js'

const NOW = 1_800_000_000_000
const LIMITS = { maxQuoteLifetimeMs: 300_000 }
const PAYEE = '0x2222222222222222222222222222222222222222'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'
const FEES = { maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }

function rig (over: Partial<DirectTransferDeps> = {}) {
  const calls = { chain: 0, fees: 0, rate: 0 }
  const deps: DirectTransferDeps = {
    now: () => NOW,
    testNetworks: () => false,
    receiptsProvable: () => true,
    ethereumChain: async () => { calls.chain += 1; return 1 },
    ethereumFees: async () => { calls.fees += 1; return FEES },
    bitcoinFeeRate: async () => { calls.rate += 1; return 12.4 },
    ...over
  }
  return { facilitator: createDirectTransferFacilitator(deps), calls }
}

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC_ASSET = ethereumAsset('mainnet', 'USDC')
const SEPOLIA_ETH = ethereumAsset('sepolia', 'ETH')
const SEPOLIA_USDC_ASSET = ethereumAsset('sepolia', 'USDC')
const ask = (asset: LegRequest['from'], amount = 25_000_000n): LegRequest => ({ from: asset, to: asset, amount })

async function legOf (facilitator: ReturnType<typeof rig>['facilitator'], request: LegRequest): Promise<Leg> {
  const [raw] = await facilitator.quote(request)
  const checked = checkQuotedLeg(raw, request, facilitator, NOW, LIMITS)
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return checked.leg
}

describe('the assets a direct transfer moves', () => {
  it('reads a coin or a pinned token by symbol, and nothing else', () => {
    expect(readDirectAsset(ETH)).toMatchObject({ kind: 'ether', chainId: 1, test: false })
    expect(readDirectAsset(USDC_ASSET)).toMatchObject({ kind: 'token', chainId: 1 })
    expect(readDirectAsset(SEPOLIA_USDC_ASSET)).toMatchObject({ kind: 'token', chainId: 11155111, test: true })
    expect(readDirectAsset(BITCOIN_ASSET)).toEqual({ kind: 'bitcoin' })
  })

  it.each([
    ['a contract address', { code: 'ETH_0_1', asset: USDC }],
    ['a lower-case symbol', { code: 'ETH_0_1', asset: 'usdc' }],
    ['a symbol with a space', { code: 'ETH_0_1', asset: 'USDC ' }],
    ['a token of another network', { code: 'ETH_0_1', asset: 'USDT@sepolia' }],
    ['an unknown network', { code: 'ETH_0_1', asset: 'USDC@polygon' }],
    ['mainnet spelled out', { code: 'ETH_0_1', asset: 'USDC@mainnet' }],
    ['a token that is not pinned', { code: 'ETH_0_1', asset: 'SHIB' }],
    ['a Bitcoin that is not BTC', { code: 'BTC_0_1', asset: 'USDC' }],
    ['Lightning', { code: 'LN_0_1', asset: 'BTC' }]
  ])('reads %s as no asset', (_name, asset) => {
    expect(readDirectAsset(asset)).toBeUndefined()
  })

  it('lists a test network\'s assets only while test networks are on', () => {
    const off = directSupportedAssets(false).map((entry) => entry.asset.asset)
    const on = directSupportedAssets(true).map((entry) => entry.asset.asset)
    expect(off).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'BTC'])
    expect(on).toEqual([...off.slice(0, 5), 'ETH@sepolia', 'USDC@sepolia', 'BTC'])
    expect(directSupportedAssets(true).find((entry) => entry.asset.asset === 'USDC')?.decimals).toBe(6)
    expect(directSupportedAssets(true).find((entry) => entry.asset.asset === 'BTC')?.decimals).toBe(8)
  })
})

describe('which pairs it serves', () => {
  it('serves the same asset to itself, and no pair of two assets', () => {
    const { facilitator } = rig()
    expect(facilitator.serves?.(ETH, ETH)).toBe(true)
    expect(facilitator.serves?.(USDC_ASSET, USDC_ASSET)).toBe(true)
    expect(facilitator.serves?.(BITCOIN_ASSET, BITCOIN_ASSET)).toBe(true)
    expect(facilitator.serves?.(ETH, USDC_ASSET)).toBe(false)
    expect(facilitator.serves?.(USDC_ASSET, ETH)).toBe(false)
  })

  it('serves no asset named by an 0x address, and quotes nothing for it', async () => {
    const { facilitator, calls } = rig()
    const named = { code: 'ETH_0_1', asset: USDC }
    expect(facilitator.serves?.(named, named)).toBe(false)
    expect(await facilitator.quote(ask(named))).toEqual([])
    expect(calls).toEqual({ chain: 0, fees: 0, rate: 0 })
  })

  it('gives a Sepolia asset no route while test networks are off, and asks the node nothing', async () => {
    const { facilitator, calls } = rig({ ethereumChain: async () => 11155111 })
    expect(facilitator.serves?.(SEPOLIA_USDC_ASSET, SEPOLIA_USDC_ASSET)).toBe(false)
    expect(await facilitator.quote(ask(SEPOLIA_USDC_ASSET))).toEqual([])
    expect(await facilitator.quote(ask(SEPOLIA_ETH))).toEqual([])
    expect(calls.fees).toBe(0)
  })

  it('serves a Sepolia asset with test networks on, and only on the chain the wallet answers on', async () => {
    const on = rig({ testNetworks: () => true, ethereumChain: async () => 11155111 })
    expect(on.facilitator.serves?.(SEPOLIA_USDC_ASSET, SEPOLIA_USDC_ASSET)).toBe(true)
    const [leg] = await on.facilitator.quote(ask(SEPOLIA_USDC_ASSET))
    expect(leg?.target).toBe(SEPOLIA_USDC)
    expect(await on.facilitator.quote(ask(USDC_ASSET))).toEqual([])
    const wrong = rig({ testNetworks: () => true, ethereumChain: async () => 1 })
    expect(await wrong.facilitator.quote(ask(SEPOLIA_USDC_ASSET))).toEqual([])
    expect(await wrong.facilitator.quote(ask(USDC_ASSET))).toHaveLength(1)
  })
})

describe('what it quotes', () => {
  it('quotes Ether at the going fee with no target, and a token at its pinned contract', async () => {
    const { facilitator } = rig()
    const ether = await legOf(facilitator, ask(ETH, 10n ** 17n))
    expect(ether).toMatchObject({ mechanism: 'transfer', custody: 'none', input: 10n ** 17n, output: 10n ** 17n, facilitator: DIRECT_TRANSFER_ID, provider: DIRECT_TRANSFER_ORIGIN, expiresAt: NOW + QUOTE_LIFETIME_MS })
    expect(ether.fee).toEqual({ asset: ETH, amount: ethFeeOf(ETHER_TRANSFER_GAS, FEES) })
    expect(ether.target).toBeUndefined()
    const token = await legOf(facilitator, ask(USDC_ASSET))
    expect(token.fee).toEqual({ asset: ETH, amount: ethFeeOf(TOKEN_TRANSFER_GAS_ESTIMATE, FEES) })
    expect(token.target).toBe(USDC)
    expect(token.inputs).toEqual({ custody: 'none', timelockBlocks: null, whoCanStop: ['nobody'] })
  })

  it('quotes Bitcoin at the rate of the next block, in satoshis', async () => {
    const { facilitator } = rig()
    const leg = await legOf(facilitator, ask(BITCOIN_ASSET, 50_000n))
    expect(leg.fee).toEqual({ asset: BITCOIN_ASSET, amount: btcFeeOf(12.4) })
    expect(leg.duration.expected).toBe(600)
  })

  it('states what the network charges on top of the amount: the gas limit the executor signs with at the fee cap, or the rate the payment is built at', async () => {
    const { facilitator } = rig()
    // The executor gives a transfer the node's estimate and a quarter more: 21,000 gas for a plain Ether transfer, and for a token the 70,000 a quote allows.
    expect((await legOf(facilitator, ask(ETH))).network).toEqual({ kind: 'gas', asset: ETH, amount: 26_250n * FEES.maxFeePerGas })
    expect((await legOf(facilitator, ask(USDC_ASSET))).network).toEqual({ kind: 'gas', asset: ETH, amount: 87_500n * FEES.maxFeePerGas })
    const test = rig({ testNetworks: () => true, ethereumChain: async () => 11155111 })
    expect((await legOf(test.facilitator, ask(SEPOLIA_USDC_ASSET))).network).toMatchObject({ kind: 'gas', asset: SEPOLIA_ETH })
    const bitcoin = await legOf(facilitator, ask(BITCOIN_ASSET, 50_000n))
    expect(bitcoin.network).toEqual({ kind: 'bitcoin', rate: 13 })
    expect(bitcoin.network).toEqual({ kind: 'bitcoin', rate: Number(bitcoin.fee.amount / 200n) })
  })

  it('never states a rate or a gas limit above what the executor signs with', async () => {
    const { facilitator } = rig({ bitcoinFeeRate: async () => MAX_BTC_FEE_RATE })
    expect((await legOf(facilitator, ask(BITCOIN_ASSET))).network).toEqual({ kind: 'bitcoin', rate: MAX_BTC_FEE_RATE })
    const tokenReserve = (await legOf(rig().facilitator, ask(USDC_ASSET))).network
    expect(tokenReserve?.kind === 'gas' && tokenReserve.amount <= TOKEN_TRANSFER_GAS_LIMIT * FEES.maxFeePerGas).toBe(true)
  })

  it('quotes nothing for a request that is not a positive amount', async () => {
    const { facilitator } = rig()
    expect(await facilitator.quote(ask(ETH, 0n))).toEqual([])
    expect(await facilitator.quote(ask(ETH, -1n))).toEqual([])
  })

  it('offers no Bitcoin route when the node answers a rate above the bound, however high or odd', async () => {
    for (const rate of [MAX_BTC_FEE_RATE + 1, 2000, Number.POSITIVE_INFINITY, Number.NaN, 0, -3, null]) {
      const { facilitator } = rig({ bitcoinFeeRate: async () => rate })
      expect(await facilitator.quote(ask(BITCOIN_ASSET)), String(rate)).toEqual([])
    }
    const { facilitator } = rig({ bitcoinFeeRate: async () => MAX_BTC_FEE_RATE })
    expect(await facilitator.quote(ask(BITCOIN_ASSET))).toHaveLength(1)
  })

  it('offers no Ethereum route when the fee cap is above the bound or malformed', async () => {
    const bad = [
      { maxFeePerGas: MAX_ETH_FEE_PER_GAS + 1n, maxPriorityFeePerGas: 1n },
      { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n },
      { maxFeePerGas: 10n, maxPriorityFeePerGas: 11n },
      null
    ]
    for (const fees of bad) {
      const { facilitator } = rig({ ethereumFees: async () => fees })
      expect(await facilitator.quote(ask(ETH))).toEqual([])
      expect(await facilitator.quote(ask(USDC_ASSET))).toEqual([])
    }
  })

  it('offers no Ethereum mainnet route while a receipt cannot be proven, and still offers Bitcoin', async () => {
    const { facilitator } = rig({ receiptsProvable: () => false })
    expect(await facilitator.quote(ask(ETH))).toEqual([])
    expect(await facilitator.quote(ask(USDC_ASSET))).toEqual([])
    expect(await facilitator.quote(ask(BITCOIN_ASSET))).toHaveLength(1)
  })

  it('offers no route when a node cannot answer', async () => {
    const down = vi.fn(async () => { throw new Error('down') })
    expect(await rig({ ethereumChain: down }).facilitator.quote(ask(ETH))).toEqual([])
    expect(await rig({ ethereumFees: down }).facilitator.quote(ask(ETH))).toEqual([])
    expect(await rig({ bitcoinFeeRate: down }).facilitator.quote(ask(BITCOIN_ASSET))).toEqual([])
  })
})

describe('prepare', () => {
  it('returns the quoted amounts and fee, and the pinned contract of a token', async () => {
    const { facilitator } = rig()
    const token = await legOf(facilitator, ask(USDC_ASSET))
    const prepared = await facilitator.prepare(token, { destination: PAYEE })
    expect(prepared).toEqual({ input: token.input, output: token.output, fee: token.fee, target: USDC })
    expect(changesOnPrepare(token, prepared)).toEqual([])
    const ether = await legOf(facilitator, ask(ETH))
    expect((await facilitator.prepare(ether, { destination: PAYEE })).target).toBe(PAYEE)
  })

  it('refuses the zero address and any pinned token contract as a recipient', async () => {
    const { facilitator } = rig()
    const ether = await legOf(facilitator, ask(ETH))
    const token = await legOf(facilitator, ask(USDC_ASSET))
    for (const destination of ['0x0000000000000000000000000000000000000000', USDC, USDC.toLowerCase(), SEPOLIA_USDC, '0xdAC17F958D2ee523a2206206994597C13D831ec7']) {
      for (const leg of [ether, token]) {
        await expect(facilitator.prepare(leg, { destination })).rejects.toMatchObject({ reason: 'lost-funds' })
      }
    }
  })

  it('refuses a destination that is not an address, or whose checksum is wrong', async () => {
    const { facilitator } = rig()
    const ether = await legOf(facilitator, ask(ETH))
    const wrongCase = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB49'.replace('c', 'C')
    for (const destination of ['', 'shop.eth', '0x12', `${PAYEE}00`, wrongCase, 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq']) {
      await expect(facilitator.prepare(ether, { destination })).rejects.toBeInstanceOf(DirectTransferRefusal)
    }
  })

  it('takes a Bitcoin address of any form the wallet reads, and refuses an Ethereum one', async () => {
    const { facilitator } = rig()
    const leg = await legOf(facilitator, ask(BITCOIN_ASSET, 50_000n))
    const address = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
    expect((await facilitator.prepare(leg, { destination: address })).target).toBe(address)
    await expect(facilitator.prepare(leg, { destination: PAYEE })).rejects.toMatchObject({ reason: 'destination' })
  })

  it('refuses a leg that is not its own', async () => {
    const { facilitator } = rig()
    const ether = await legOf(facilitator, ask(ETH))
    await expect(facilitator.prepare({ ...ether, to: USDC_ASSET }, { destination: PAYEE })).rejects.toMatchObject({ reason: 'leg' })
    await expect(facilitator.prepare({ ...ether, output: ether.output - 1n }, { destination: PAYEE })).rejects.toMatchObject({ reason: 'amount' })
  })

  it('sends nothing: prepare asks no node', async () => {
    const { facilitator, calls } = rig()
    const ether = await legOf(facilitator, ask(ETH))
    const before = { ...calls }
    await facilitator.prepare(ether, { destination: PAYEE })
    expect(calls).toEqual(before)
  })
})

describe('in the planner', () => {
  it('makes one route for an ask the person can pay in the asset asked', async () => {
    const { facilitator } = rig()
    const ask = { unit: { symbol: 'USDC', decimals: 6 }, accepts: [{ asset: USDC_ASSET, amount: '25.00' }] }
    const result = await composeRoutes({ ask, holdings: [{ asset: USDC_ASSET, balance: 100_000_000n }, { asset: ETH, balance: 10n ** 17n }], quoters: [facilitator], supported: directSupportedAssets(false), now: NOW })
    expect(result.routes).toHaveLength(1)
    expect(result.routes[0]?.legs[0]).toMatchObject({ facilitator: DIRECT_TRANSFER_ID, input: 25_000_000n, output: 25_000_000n, mechanism: 'transfer' })
    expect(result.refused).toEqual([])
  })

  it('refuses an accept naming a contract address as unsupported, before any quote', async () => {
    const { facilitator, calls } = rig()
    const ask = { unit: { symbol: 'USDC', decimals: 6 }, accepts: [{ asset: { code: 'ETH_0_1', asset: USDC }, amount: '25.00' }] }
    const result = await composeRoutes({ ask, holdings: [], quoters: [facilitator], supported: directSupportedAssets(false), now: NOW })
    expect(result.routes).toEqual([])
    expect(result.refused).toEqual([{ asset: { code: 'ETH_0_1', asset: USDC }, reason: 'unsupported-asset' }])
    expect(calls).toEqual({ chain: 0, fees: 0, rate: 0 })
  })

  it('refuses a Sepolia accept with the setting off, and gives it no route with the setting on but the fee node down', async () => {
    const ask = { unit: { symbol: 'USDC', decimals: 6 }, accepts: [{ asset: SEPOLIA_USDC_ASSET, amount: '1.00' }] }
    const off = rig({ ethereumChain: async () => 11155111 })
    const refused = await composeRoutes({ ask, holdings: [{ asset: SEPOLIA_USDC_ASSET, balance: 5_000_000n }], quoters: [off.facilitator], supported: directSupportedAssets(false), now: NOW })
    expect(refused.routes).toEqual([])
    expect(refused.refused[0]?.reason).toBe('unsupported-asset')
    const on = rig({ testNetworks: () => true, ethereumChain: async () => 11155111 })
    const routed = await composeRoutes({ ask, holdings: [{ asset: SEPOLIA_USDC_ASSET, balance: 5_000_000n }, { asset: SEPOLIA_ETH, balance: 10n ** 17n }], quoters: [on.facilitator], supported: directSupportedAssets(true), now: NOW })
    expect(routed.routes).toHaveLength(1)
  })
})

describe('the network fee of a leg once the payee is known', () => {
  const estimating = (estimate: number | null, over: Partial<DirectTransferDeps> = {}) => {
    const asked: { to: string, value?: bigint, data?: Uint8Array }[] = []
    const { facilitator } = rig({ estimateGas: async (call) => { asked.push(call); return estimate }, ...over })
    return { facilitator, asked }
  }
  const gas = (units: bigint): { kind: 'gas', asset: typeof ETH, amount: bigint } => ({ kind: 'gas', asset: ETH, amount: units * FEES.maxFeePerGas })

  it('is the node\'s estimate for the payee and a quarter more, which a contract payee puts above a plain transfer\'s', async () => {
    const { facilitator, asked } = estimating(28_000)
    const leg = await legOf(facilitator, ask(ETH, 10n ** 18n))
    expect(leg.network).toEqual(gas(26_250n))
    expect(await facilitator.networkFor?.(leg, PAYEE)).toEqual(gas(35_000n))
    expect(asked).toEqual([{ to: PAYEE, value: 10n ** 18n }])
  })

  it('is the estimate for the token\'s transfer to the payee, with the data the executor will sign, and may be under what the quote allows', async () => {
    const { facilitator, asked } = estimating(52_000)
    const leg = await legOf(facilitator, ask(USDC_ASSET))
    expect(await facilitator.networkFor?.(leg, PAYEE)).toEqual(gas(65_000n))
    expect(asked[0]?.to).toBe(USDC)
    expect(asked[0]?.value).toBeUndefined()
    expect(asked[0]?.data).toEqual(encodeTransfer(PAYEE, 25_000_000n))
  })

  it.each([
    ['a node that does not answer', null],
    ['an estimate under a plain transfer\'s for Ether', 20_999],
    ['an estimate above what a transfer may be given', Number(TOKEN_TRANSFER_GAS_LIMIT) + 1]
  ])('is null for %s, which is a leg not offered', async (_name, estimate) => {
    const { facilitator } = estimating(estimate)
    const leg = await legOf(facilitator, ask(ETH, 10n ** 18n))
    expect(await facilitator.networkFor?.(leg, PAYEE)).toBeNull()
  })

  it('is null while the going fee cannot be read or is above what the browser pays', async () => {
    for (const fees of [null, { maxFeePerGas: MAX_ETH_FEE_PER_GAS + 1n, maxPriorityFeePerGas: 1n }]) {
      let calls = 0
      const { facilitator } = rig({ estimateGas: async () => 21_000, ethereumFees: async () => { calls += 1; return calls === 1 ? FEES : fees } })
      const leg = await legOf(facilitator, ask(ETH, 10n ** 18n))
      expect(await facilitator.networkFor?.(leg, PAYEE)).toBeNull()
    }
  })

  it('leaves the quote as it stands for a Bitcoin leg, a payee that is no address and a facilitator wired with no estimate', async () => {
    const { facilitator } = estimating(21_000)
    const bitcoin = await legOf(facilitator, ask(BITCOIN_ASSET, 50_000n))
    expect(await facilitator.networkFor?.(bitcoin, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')).toBeUndefined()
    const ether = await legOf(facilitator, ask(ETH, 10n ** 18n))
    expect(await facilitator.networkFor?.(ether, 'not an address')).toBeUndefined()
    const bare = rig().facilitator
    expect(await bare.networkFor?.(await legOf(bare, ask(ETH, 10n ** 18n)), PAYEE)).toBeUndefined()
  })
})
