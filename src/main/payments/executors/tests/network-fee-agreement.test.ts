// The planner offers a route and the executor refuses it at the same holding: the two ask one question, so they may not differ at the boundary. For gas the planner reserves the
// most the executor would sign, so a route that is offered is refused at Pay for the fee only when it has risen past what was reserved, and the executor refuses before any transaction of the leg when it is not covered.
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, directSupportedAssets, ethereumAsset } from '../../../../payments/assets.js'
import { composeRoutes } from '../../../../payments/compose.js'
import type { Facilitator } from '../../../../payments/facilitator.js'
import { laterLegRate } from '../../../../payments/fees.js'
import { pair, quoted, quoter } from '../../../../payments/tests/fixtures.js'
import type { Holding, LegRequest, PaymentAsk } from '../../../../payments/types.js'
import { encodeAddress } from '../../../../wallet/btc/btc-address.js'
import { FeeNotCovered, LegError } from '../executor.js'
import { readDeclaredLegs } from '../../../../payments/declared-legs.js'
import { channelRig, quoteFor, DAI_INPUT, ETH_INPUT, OUTPUT } from './channel-rig.js'
import { swapRig } from './uniswap-rig.js'
import { UNISWAP_ID } from '../../../../payments/facilitators/uniswap.js'
import type { Rig } from './rig.js'
import { ask, BTC_ADDRESS, BTC_PAYEE, FEES, NOW, PAYEE, rig } from './rig.js'

const SUPPORTED = directSupportedAssets(false)
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
/** A Taproot payee: the planner prices every payee at this size, so with it the two agree to the satoshi. */
const TAPROOT_SCRIPT = Uint8Array.from([0x51, 0x20, ...new Array<number>(32).fill(7)])
const TAPROOT_PAYEE = encodeAddress(TAPROOT_SCRIPT, 'mainnet') ?? ''
const AMOUNT = 50_000n

const refusedFor = async (promise: Promise<unknown>): Promise<string | undefined> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  return error instanceof LegError ? error.message : undefined
}

const refusalOf = async (promise: Promise<unknown>): Promise<LegError | undefined> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  return error instanceof LegError ? error : undefined
}

async function offered (r: Rig, holdings: readonly Holding[], plan: PaymentAsk): Promise<boolean> {
  return (await composeRoutes({ ask: plan, holdings, quoters: [r.facilitator], supported: SUPPORTED, now: NOW, payeeHasCode: async () => false })).routes.length > 0
}

/** The sats the Bitcoin world holds, as the planner and the executor are each given them. */
function holdSats (r: Rig, coins: readonly number[]): Holding {
  r.btc.world.coins = coins.map((value, index) => ({ txid: `${String(index + 1).padStart(2, '0')}`.repeat(32), index: 0, sats: value, address: BTC_ADDRESS }))
  return { asset: BITCOIN_ASSET, balance: BigInt(coins.reduce((sum, value) => sum + value, 0)), coins: { sats: coins, kind: 'p2wpkh' } }
}

const bitcoinAsk: PaymentAsk = { unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: BITCOIN_ASSET, amount: '0.0005' }] }

describe('Bitcoin: the planner and the executor agree on the fee', () => {
  // 11 virtual bytes of frame, 43 for a Taproot payee and 68 for one input, at 10 satoshis per virtual byte.
  const FEE = (11n + 43n + 68n) * 10n

  it.each([
    ['at the amount and its fee', AMOUNT + FEE, true],
    ['a satoshi under it', AMOUNT + FEE - 1n, false],
    ['at the amount alone', AMOUNT, false]
  ])('%s', async (_name, held, covers) => {
    const r = rig()
    r.btc.world.rate = 10
    r.btc.world.payTo = () => TAPROOT_SCRIPT
    const holding = holdSats(r, [Number(held)])
    expect(await offered(r, [holding], bitcoinAsk)).toBe(covers)
    const leg = await r.confirm(ask(BITCOIN_ASSET, AMOUNT), TAPROOT_PAYEE)
    const refused = await refusedFor(r.executor().start(leg, r.signal))
    expect(refused === undefined).toBe(covers)
    if (!covers) expect(refused).toContain('network fee')
  })

  it('agree on the inputs a payment takes: many small coins that sum to the amount are refused by both', async () => {
    const r = rig()
    r.btc.world.rate = 10
    const holding = holdSats(r, new Array<number>(60).fill(1_000))
    expect(await offered(r, [holding], bitcoinAsk)).toBe(false)
    expect(await refusedFor(r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), TAPROOT_PAYEE), r.signal))).toContain('network fee')
  })

  it('never offers what the executor then refuses, whatever the payee and the rate, across the boundary', async () => {
    for (const rate of [1, 2.5, 10, 10.2, 33.3]) {
      for (const payee of [BTC_PAYEE, TAPROOT_PAYEE]) {
        for (let held = 50_000; held <= 54_000; held += 37) {
          const r = rig()
          r.btc.world.rate = rate
          if (payee === TAPROOT_PAYEE) r.btc.world.payTo = () => TAPROOT_SCRIPT
          const holding = holdSats(r, [held])
          if (!await offered(r, [holding], bitcoinAsk)) continue
          const leg = await r.confirm(ask(BITCOIN_ASSET, AMOUNT), payee)
          expect(await refusedFor(r.executor().start(leg, r.signal)), `${String(held)} sats at ${String(rate)} to ${payee}`).toBeUndefined()
        }
      }
    }
    // About a thousand payments are planned and built, one per amount across the boundary: more than five seconds on a loaded machine.
  }, 60_000)

  it('offers no more than the executor would build when the rate is a whole number, for any payee', async () => {
    // The planner prices the payee at the largest output; a smaller payee leaves the executor room the planner did not count, never the other way.
    const r = rig()
    r.btc.world.rate = 10
    const small = AMOUNT + (11n + 31n + 68n) * 10n
    const holding = holdSats(r, [Number(small)])
    expect(await offered(r, [holding], bitcoinAsk)).toBe(false)
    expect(await refusedFor(r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal))).toBeUndefined()
  })
})

describe('Bitcoin after a swap: the planner reserves the payment at a rate above the one it read', () => {
  const RATE = 10
  const swap = quoter('swap', [pair(ETH, BITCOIN_ASSET)], (request) => [quoted(request, { input: 10n ** 16n, network: { kind: 'gas', asset: ETH, amount: 1_000n } })])
  const offeredAfterSwap = async (r: Rig, own: readonly number[]): Promise<boolean> => {
    r.btc.world.rate = RATE
    const holding = holdSats(r, own)
    const quoters = [swap as unknown as Facilitator, r.facilitator]
    const routes = (await composeRoutes({ ask: bitcoinAsk, holdings: [{ asset: ETH, balance: 10n ** 18n }, holding], quoters, supported: SUPPORTED, now: NOW, payeeHasCode: async () => false })).routes
    return routes.some((route) => route.legs.length === 2)
  }

  /** The least Bitcoin the person must hold beside the coin the swap delivers for the payment to be offered. */
  async function least (): Promise<number> {
    let low = 0
    let high = 100_000
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (await offeredAfterSwap(rig(), [middle])) high = middle
      else low = middle + 1
    }
    return low
  }

  it('is paid by the executor at a rate that rose within the margin, and refused at one far above it, with that holding', async () => {
    expect(laterLegRate(RATE), 'the payment is priced above the rate read').toBeGreaterThan(RATE)
    const need = await least()
    expect(need).toBeGreaterThan(0)
    expect(await offeredAfterSwap(rig(), [need - 1])).toBe(false)
    for (const [rate, paid] of [[RATE, true], [laterLegRate(RATE), true], [RATE * 4, false]] as const) {
      const r = rig()
      r.btc.world.rate = RATE
      // The coin the swap delivered is the payment's amount, beside the coins the person held.
      holdSats(r, [Number(AMOUNT), need])
      const leg = await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE)
      r.btc.world.rate = rate
      const refused = await refusedFor(r.executor().start(leg, r.signal))
      expect(refused === undefined, `a rate of ${String(rate)} sat/vB`).toBe(paid)
      if (!paid) expect(refused).toContain('network fee')
    }
  })
})

describe('Ether: the planner and the executor agree on the gas', () => {
  const amount = 500_000_000_000_000_000n
  const plan: PaymentAsk = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.5' }] }
  // The executor signs with the node's 21,000 gas and a quarter more, at the fee cap.
  const GAS = 26_250n * FEES.maxFeePerGas

  it.each([
    ['at the amount and the gas', amount + GAS, true],
    ['a wei under it', amount + GAS - 1n, false],
    ['at the amount alone', amount, false]
  ])('%s', async (_name, held, covers) => {
    const r = rig()
    r.eth.world.coin = held
    expect(await offered(r, [{ asset: ETH, balance: held }], plan)).toBe(covers)
    const refused = await refusalOf(r.executor().start(await r.confirm(ask(ETH, amount), PAYEE), r.signal))
    expect(refused === undefined).toBe(covers)
    if (!covers) expect(refused).toBeInstanceOf(FeeNotCovered)
  })
})

describe('a token: the planner and the executor agree that its gas is paid in Ether', () => {
  const usdc = 25_000_000n
  const plan: PaymentAsk = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: USDC, amount: '25' }] }
  // The planner reserves the most a token transfer may be given, 150,000 gas, since the quote names no payee for the node to estimate it for; the executor, the node's
  // estimate (52,000 here) and a quarter more.
  const PLANNED = 150_000n * FEES.maxFeePerGas
  const EXECUTED = 65_000n * FEES.maxFeePerGas

  it('refuses both with no Ether, and offers only what the executor then signs', async () => {
    for (const ether of [0n, EXECUTED - 1n, EXECUTED, PLANNED - 1n, PLANNED, PLANNED * 3n]) {
      const r = rig()
      r.eth.world.coin = ether
      r.eth.world.token = usdc
      const holdings: Holding[] = [{ asset: USDC, balance: usdc }, { asset: ETH, balance: ether }]
      const refused = await refusalOf(r.executor().start(await r.confirm(ask(USDC, usdc), PAYEE), r.signal))
      expect(refused === undefined, `executor with ${String(ether)} wei`).toBe(ether >= EXECUTED)
      if (refused !== undefined) expect(refused).toBeInstanceOf(FeeNotCovered)
      expect(await offered(r, holdings, plan), `planner with ${String(ether)} wei`).toBe(ether >= PLANNED)
    }
  })
})

describe('an installed facilitator: the planner and the executor agree on the gas of its signatures', () => {
  const plan: PaymentAsk = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: USDC, amount: (OUTPUT / 1_000_000n).toString() }] }
  // Each signature may be given up to 700,000 gas, which is what the planner reserves for it and the executor requires, all of them, before it signs the first.
  const PER_STEP = 700_000n * FEES.maxFeePerGas
  const ASSUMED_BEFORE = 250_000n * FEES.maxFeePerGas
  const dai = ethereumAsset('mainnet', 'DAI')

  it('with Ether in, reserves the gas of its one signature beside the amount', async () => {
    for (const [coin, covers] of [[ETH_INPUT + PER_STEP, true], [ETH_INPUT + PER_STEP - 1n, false], [ETH_INPUT + ASSUMED_BEFORE, false]] as const) {
      const r = channelRig()
      r.eth.world.coin = coin
      const routes = (await composeRoutes({ ask: plan, holdings: [{ asset: ETH, balance: coin }], quoters: [r.facilitator], supported: SUPPORTED, now: NOW })).routes
      expect(routes.length > 0, `planner with ${String(coin)} wei`).toBe(covers)
      expect(await refusedFor(r.executor().start(await r.confirm(), r.signal)) === undefined, `executor with ${String(coin)} wei`).toBe(covers)
    }
  })

  it('with a token in, reserves the gas of both its signatures in Ether, and not the token', async () => {
    for (const [coin, covers] of [[2n * PER_STEP, true], [2n * PER_STEP - 1n, false], [PER_STEP, false]] as const) {
      const r = channelRig()
      r.world.from = 'DAI'
      r.eth.world.coin = coin
      const holdings: Holding[] = [{ asset: dai, balance: DAI_INPUT }, { asset: ETH, balance: coin }]
      const routes = (await composeRoutes({ ask: plan, holdings, quoters: [r.facilitator], supported: SUPPORTED, now: NOW })).routes
      expect(routes.length > 0, `planner with ${String(coin)} wei`).toBe(covers)
      expect(await refusedFor(r.executor().start(await r.confirm(PAYEE, undefined, r.request('DAI')), r.signal)) === undefined, `executor with ${String(coin)} wei`).toBe(covers)
    }
  })

  it('refuses before the first of its signatures, not after the allowance is paid for, when the Ether covers 250,000 gas each and not what each may be given', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    r.eth.world.coin = 2n * PER_STEP - 1n
    const refused = await refusalOf(r.executor().start(await r.confirm(PAYEE, undefined, r.request('DAI')), r.signal))
    expect(refused).toBeInstanceOf(FeeNotCovered)
    expect(r.eth.world.signs).toBe(0)
    expect(r.eth.world.sent).toEqual([])
    r.eth.world.coin = 2n * ASSUMED_BEFORE
    expect(await refusalOf(r.executor().start(await r.confirm(PAYEE, undefined, r.request('DAI')), r.signal))).toBeInstanceOf(FeeNotCovered)
    expect(r.eth.world.signs).toBe(0)
  })

  it('reserves what a quote states for each signature, which the executor requires and no more', async () => {
    const capped = 150_000n * FEES.maxFeePerGas + 300_000n * FEES.maxFeePerGas
    for (const [coin, covers] of [[capped, true], [capped - 1n, false]] as const) {
      const r = channelRig()
      r.world.from = 'DAI'
      r.world.quote = () => [quoteFor('DAI', { gas: [150_000, 300_000] })]
      r.eth.world.coin = coin
      const holdings: Holding[] = [{ asset: dai, balance: DAI_INPUT }, { asset: ETH, balance: coin }]
      const routes = (await composeRoutes({ ask: plan, holdings, quoters: [r.facilitator], supported: SUPPORTED, now: NOW })).routes
      expect(routes.length > 0, `planner with ${String(coin)} wei`).toBe(covers)
      expect(await refusedFor(r.executor().start(await r.confirm(PAYEE, undefined, r.request('DAI')), r.signal)) === undefined, `executor with ${String(coin)} wei`).toBe(covers)
    }
  })

  it('has no leg from a test network to reserve gas for: a declaration admits only the mainnet', () => {
    expect(readDeclaredLegs(['swap:ETH@sepolia>USDC'])).toMatchObject({ ok: false, reason: 'form' })
  })
})

describe('Uniswap: the planner reserves the gas of the swap, and of the allowances it still lacks, beside what the swap takes in', () => {
  const plan: PaymentAsk = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: USDC, amount: '1500' }] }
  const request = (from: string): LegRequest => ({ from: ethereumAsset('mainnet', from), to: USDC, amount: 1_500_000_000n })
  const swaps = async (r: ReturnType<typeof swapRig>, holdings: readonly Holding[]): Promise<number> =>
    (await composeRoutes({ ask: plan, holdings, quoters: [r.facilitator], supported: SUPPORTED, now: NOW })).routes.filter((route) => route.legs[0]?.facilitator === UNISWAP_ID).length

  it('with Ether in: offered at the cap, not a wei under it, and the executor signs wherever it is offered', async () => {
    const probe = swapRig()
    const leg = (await probe.confirm(request('ETH'))).leg
    const gas = leg.network?.kind === 'gas' ? leg.network.amount : -1n
    // The sheet shows the fee of a swap at 300,000 gas; the planner reserves the most the executor signs for it, 700,000.
    expect(gas).toBe(700_000n * FEES.maxFeePerGas)
    for (const [held, covers] of [[leg.input + gas, true], [leg.input + gas - 1n, false], [leg.input, false]] as const) {
      const r = swapRig()
      r.eth.world.coin = held
      expect(await swaps(r, [{ asset: ETH, balance: held }]) > 0, `planner with ${String(held)} wei`).toBe(covers)
      if (covers) expect(await refusedFor(r.executor().start(await r.confirm(request('ETH')), r.signal)), `executor with ${String(held)} wei`).toBeUndefined()
    }
  })

  it('with a token in: offered with the Ether for the swap and both allowances at their caps, which is what the executor requires before it sends the first when none is yet given', async () => {
    const probe = swapRig()
    const leg = (await probe.confirm(request('DAI'))).leg
    const gas = leg.network?.kind === 'gas' ? leg.network.amount : -1n
    for (const [ether, covers] of [[gas, true], [gas - 1n, false], [0n, false]] as const) {
      const r = swapRig()
      r.eth.world.coin = ether
      r.eth.world.token = leg.input
      const dai = ethereumAsset('mainnet', 'DAI')
      expect(await swaps(r, [{ asset: dai, balance: leg.input }, { asset: ETH, balance: ether }]) > 0, `planner with ${String(ether)} wei`).toBe(covers)
      // The executor needs exactly this much when the token has no allowance yet: it refuses a wei under it, before the first allowance, and signs at it.
      expect(await refusedFor(r.executor().start(await r.confirm(request('DAI')), r.signal)) === undefined, `executor with ${String(ether)} wei`).toBe(ether >= gas)
    }
  })
})
