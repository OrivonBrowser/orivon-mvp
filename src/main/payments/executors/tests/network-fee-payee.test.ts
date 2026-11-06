// The planner prices a payment for the payee it pays, from the person's node, and the executor prices it again when it signs: the two read the same estimate with the
// same margin, so a route is offered exactly when the executor will sign it, and a fee that rises between the plan and the signature is refused in true words.
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, directSupportedAssets, ethereumAsset } from '../../../../payments/assets.js'
import { composeRoutes } from '../../../../payments/compose.js'
import type { ComposeResult } from '../../../../payments/compose.js'
import type { Facilitator } from '../../../../payments/facilitator.js'
import { SWAP_GAS_ESTIMATE } from '../../../../payments/facilitators/uniswap.js'
import { heldCoinsOf } from '../../../../payments/network-fee.js'
import type { Holding, Leg, LegRequest, PaymentAsk } from '../../../../payments/types.js'
import { encodeAddress } from '../../../../wallet/btc/btc-address.js'
import { LegError } from '../executor.js'
import { PortError } from '../ports.js'
import { ask, BTC_ADDRESS, FEES, NOW, PAYEE, rig } from './rig.js'
import { swapRig } from './uniswap-rig.js'

const SUPPORTED = directSupportedAssets(false)
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const TAPROOT_SCRIPT = Uint8Array.from([0x51, 0x20, ...new Array<number>(32).fill(7)])
const TAPROOT_ADDRESS = encodeAddress(TAPROOT_SCRIPT, 'mainnet') ?? ''
const WORDS = /hold enough for this payment and its network fee/

const refusedFor = async (promise: Promise<unknown>): Promise<string | undefined> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  return error instanceof LegError ? error.message : undefined
}

/** What `planRoutes` does with a route of one leg: the facilitator that quoted it states the fee for the payee, or the route is not offered. */
const pricedBy = (facilitator: Facilitator) => async (legs: readonly Leg[]): Promise<readonly Leg[] | null> => {
  const only = legs.length === 1 ? legs[0] : undefined
  if (only === undefined) return legs
  const network = await facilitator.networkFor?.(only, PAYEE)
  return network === null ? null : network === undefined ? legs : [{ ...only, network }]
}

async function planned (facilitator: Facilitator, holdings: readonly Holding[], plan: PaymentAsk, withPayee: boolean): Promise<ComposeResult> {
  return await composeRoutes({ ask: plan, holdings, quoters: [facilitator], supported: SUPPORTED, now: NOW, ...(withPayee ? { priced: pricedBy(facilitator) } : {}) })
}

describe('a payee that is a contract: the planner reads the gas of the payment to it as the executor does', () => {
  const amount = 500_000_000_000_000_000n
  const plan: PaymentAsk = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.5' }] }
  // A Safe takes 28,000 gas where a plain transfer takes 21,000: the node's estimate and a quarter more, at the fee cap, against the 26,250 the quote can only state.
  const QUOTED = 26_250n * FEES.maxFeePerGas
  const NEEDED = 35_000n * FEES.maxFeePerGas

  it.each([
    ['at what the quote states', QUOTED, false],
    ['a wei under what the node says', NEEDED - 1n, false],
    ['at what the node says', NEEDED, true]
  ])('Ether %s', async (_name, gas, covers) => {
    const r = rig()
    r.eth.world.gas = 28_000
    r.eth.world.coin = amount + gas
    const holdings: Holding[] = [{ asset: ETH, balance: amount + gas }]
    expect((await planned(r.facilitator, holdings, plan, false)).routes.length > 0, 'planner with no payee').toBe(gas >= QUOTED)
    expect((await planned(r.facilitator, holdings, plan, true)).routes.length > 0, 'planner').toBe(covers)
    const refused = await refusedFor(r.executor().start(await r.confirm(ask(ETH, amount), PAYEE), r.signal))
    expect(refused === undefined, 'executor').toBe(covers)
    if (!covers) expect(refused).toMatch(WORDS)
  })

  it.each([
    ['at what the quote states', 87_500n * FEES.maxFeePerGas, false],
    ['a wei under what the node says', 100_000n * FEES.maxFeePerGas - 1n, false],
    ['at what the node says', 100_000n * FEES.maxFeePerGas, true]
  ])('a token %s', async (_name, ether, covers) => {
    const usdc = 25_000_000n
    const tokenPlan: PaymentAsk = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: USDC, amount: '25' }] }
    const r = rig()
    r.eth.world.gas = 80_000
    r.eth.world.coin = ether
    r.eth.world.token = usdc
    const holdings: Holding[] = [{ asset: USDC, balance: usdc }, { asset: ETH, balance: ether }]
    expect((await planned(r.facilitator, holdings, tokenPlan, true)).routes.length > 0, 'planner').toBe(covers)
    const refused = await refusedFor(r.executor().start(await r.confirm(ask(USDC, usdc), PAYEE), r.signal))
    expect(refused === undefined, 'executor').toBe(covers)
  })

  it('is not offered while the node cannot estimate the payment, and the sheet names no fee for it', async () => {
    const r = rig()
    r.eth.world.coin = amount + 10n ** 18n
    r.eth.port.estimateGas = async () => { throw new PortError('unavailable') }
    const result = await planned(r.facilitator, [{ asset: ETH, balance: amount + 10n ** 18n }], plan, true)
    expect(result.routes).toEqual([])
    expect(result.feeShort).toEqual([])
  })
})

describe('a fee that rises between the plan and the signature', () => {
  it('is refused in words that name the network fee, and nothing is signed', async () => {
    const amount = 500_000_000_000_000_000n
    const plan: PaymentAsk = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.5' }] }
    const held = amount + 26_250n * FEES.maxFeePerGas
    const r = rig()
    r.eth.world.coin = held
    expect((await planned(r.facilitator, [{ asset: ETH, balance: held }], plan, true)).routes).toHaveLength(1)
    const leg = await r.confirm(ask(ETH, amount), PAYEE)
    r.eth.world.fees = { maxFeePerGas: FEES.maxFeePerGas * 2n, maxPriorityFeePerGas: FEES.maxPriorityFeePerGas }
    expect(await refusedFor(r.executor().start(leg, r.signal))).toMatch(WORDS)
    expect(r.eth.world.signs).toBe(0)
  })
})

describe('Uniswap: a swap paid in Ether that the node says needs over 240,000 gas', () => {
  const plan: PaymentAsk = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: USDC, amount: '1500' }] }
  const request = (from: string): LegRequest => ({ from: ethereumAsset('mainnet', from), to: USDC, amount: 1_500_000_000n })
  // 260,000 and a quarter more is 325,000 against the 300,000 the quote allows.
  const NEEDED = 325_000n * FEES.maxFeePerGas

  it('is offered with the gas the executor needs and not a wei under it, though the quote allows less', async () => {
    const probe = swapRig()
    const leg = (await probe.confirm(request('ETH'))).leg
    const quoted = leg.network?.kind === 'gas' ? leg.network.amount : -1n
    expect(quoted).toBe(SWAP_GAS_ESTIMATE * FEES.maxFeePerGas)
    for (const [gas, covers] of [[quoted, false], [NEEDED - 1n, false], [NEEDED, true]] as const) {
      const r = swapRig()
      r.eth.world.gas = 260_000
      r.eth.world.coin = leg.input + gas
      const holdings: Holding[] = [{ asset: ETH, balance: leg.input + gas }]
      expect((await planned(r.facilitator, holdings, plan, false)).routes.length > 0, 'planner with no payee').toBe(true)
      expect((await planned(r.facilitator, holdings, plan, true)).routes.length > 0, `planner with ${String(gas)} wei over the swap`).toBe(covers)
      expect(await refusedFor(r.executor().start(await r.confirm(request('ETH')), r.signal)) === undefined, `executor with ${String(gas)} wei over the swap`).toBe(covers)
    }
  })
})

describe('Uniswap: a token swap whose allowances are already given', () => {
  const plan: PaymentAsk = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: USDC, amount: '1500' }] }
  const request: LegRequest = { from: ethereumAsset('mainnet', 'DAI'), to: USDC, amount: 1_500_000_000n }

  it('is hidden by up to 120,000 gas that the executor would not ask for: the planner reserves both allowances the quote assumes', async () => {
    const probe = swapRig()
    const leg = (await probe.confirm(request)).leg
    const quoted = leg.network?.kind === 'gas' ? leg.network.amount : -1n
    const swapAlone = SWAP_GAS_ESTIMATE * FEES.maxFeePerGas
    expect(quoted - swapAlone).toBe(120_000n * FEES.maxFeePerGas)
    for (const [ether, offered, signs] of [[swapAlone - 1n, false, false], [swapAlone, false, true], [quoted - 1n, false, true], [quoted, true, true]] as const) {
      const r = swapRig()
      r.world.tokenAllowance = 2n ** 200n
      r.world.permit2 = { amount: 2n ** 150n, expiration: BigInt(Math.floor(NOW / 1000)) + 10_000_000n }
      r.eth.world.coin = ether
      r.eth.world.token = leg.input
      const holdings: Holding[] = [{ asset: ethereumAsset('mainnet', 'DAI'), balance: leg.input }, { asset: ETH, balance: ether }]
      expect((await planned(r.facilitator, holdings, plan, true)).routes.length > 0, `planner with ${String(ether)} wei`).toBe(offered)
      expect(await refusedFor(r.executor().start(await r.confirm(request), r.signal)) === undefined, `executor with ${String(ether)} wei`).toBe(signs)
    }
  })
})

describe('a Bitcoin holding made of coins of both kinds: the planner and the executor price it alike', () => {
  const plan: PaymentAsk = { unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: BITCOIN_ASSET, amount: '0.0005' }] }

  it('offers a payment exactly when the executor will build it, across the boundary', async () => {
    const answers = new Set<boolean>()
    for (let total = 51_800; total <= 52_100; total += 7) {
      const r = rig()
      r.btc.world.rate = 10
      r.btc.world.payTo = () => TAPROOT_SCRIPT
      const half = Math.floor(total / 2)
      r.btc.world.coins = [
        { txid: '01'.repeat(32), index: 0, sats: half, address: BTC_ADDRESS },
        { txid: '02'.repeat(32), index: 0, sats: total - half, address: TAPROOT_ADDRESS }
      ]
      const coins = heldCoinsOf(r.btc.world.coins)
      expect(coins?.mixed).toBe(true)
      const holdings: Holding[] = [{ asset: BITCOIN_ASSET, balance: BigInt(total), ...(coins === undefined ? {} : { coins }) }]
      const offered = (await planned(r.facilitator, holdings, plan, false)).routes.length > 0
      const leg = await r.confirm(ask(BITCOIN_ASSET, 50_000n), TAPROOT_ADDRESS)
      const refused = await refusedFor(r.executor().start(leg, r.signal))
      expect(refused === undefined, `${String(total)} sats`).toBe(offered)
      answers.add(offered)
    }
    expect([...answers].sort()).toEqual([false, true])
  })
})
