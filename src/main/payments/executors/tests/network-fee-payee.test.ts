// What the planner reserves for the gas of a payment is the most the executor would ever sign for it, and the executor, once the person presses Pay, estimates and refuses
// before any transaction of the leg when the whole leg is not covered at what it will sign. So a route that is offered is refused at Pay for a fee only when it has risen past what was reserved, and nothing is paid
// for a step the rest cannot follow. Each case drives the real planner and the real executor over one world, across the boundary.
import { describe, expect, it } from 'vitest'
import { directSupportedAssets, ethereumAsset } from '../../../../payments/assets.js'
import { composeRoutes } from '../../../../payments/compose.js'
import type { ComposeResult } from '../../../../payments/compose.js'
import type { Facilitator } from '../../../../payments/facilitator.js'
import { withLaterLegMargin } from '../../../../payments/fees.js'
import { BITCOIN_ASSET } from '../../../../payments/assets.js'
import { mostOf } from '../../holdings.js'
import { btcMoneyOver } from '../../../../packages/wallet/btc/money/tests/held-coins.js'
import { pair, quoted, quoter } from '../../../../payments/tests/fixtures.js'
import type { AssetRef, Holding, LegRequest, PaymentAsk } from '../../../../payments/types.js'
import { buildTransaction } from '../../../../packages/coin-lib/btc/btc-build.js'
import type { BuildDeps, BuildInput } from '../../../../packages/coin-lib/btc/btc-build.js'
import { decodeAddress } from '../../../../packages/coin-lib/btc/btc-address.js'
import { BIP84, BIP86, funding, ownAddress, ownScript, publicKeyAt } from '../../../../packages/coin-lib/btc/tests/psbt-fixtures.js'
import { FeeNotCovered, LegError } from '../executor.js'
import { pricesOver } from '../../tests/prices.js'
import { ask, FEES, NOW, PAYEE, PAYER, rig } from './rig.js'

const SUPPORTED = directSupportedAssets(false)
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const WORDS = /hold enough for this payment and its network fee/

const refusalOf = async (promise: Promise<unknown>): Promise<LegError | undefined> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  return error instanceof LegError ? error : undefined
}

/** The routes the planner offers for `holdings`, for a payee that is a contract (`true`), an account (`false`) or cannot be told (`null`). */
async function planned (quoters: readonly Facilitator[], holdings: readonly Holding[], plan: PaymentAsk, code: boolean | null = false): Promise<ComposeResult> {
  const price = pricesOver({ ethereumFees: async () => FEES, code: async () => { if (code === null) throw new Error('no node'); return code ? Uint8Array.of(1) : new Uint8Array() } })(PAYER.origin)
  const payeeCost = async (asset: AssetRef): Promise<bigint | undefined> => (await price(asset.code, [{ kind: 'transfer', asset: asset.asset, to: PAYEE, amount: '1' }]))?.reserve
  return await composeRoutes({ ask: plan, holdings, quoters, supported: SUPPORTED, now: NOW, payeeHasCode: async () => code, payeeCost })
}

describe('Ether to a payee that is a contract', () => {
  const amount = 500_000_000_000_000_000n
  const plan: PaymentAsk = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.5' }] }
  const ACCOUNT = 26_250n * FEES.maxFeePerGas
  // A Safe takes 28,000 gas where a plain transfer takes 21,000: the node's estimate and a quarter more is what the executor signs. The planner, which cannot ask the node
  // about a payment before the person presses Pay, reserves the most a transfer may be given.
  const NEEDED = 35_000n * FEES.maxFeePerGas
  const CAP = 150_000n * FEES.maxFeePerGas

  it('is offered at the cap and not a wei under it, and the executor signs wherever it is offered', async () => {
    for (const gas of [ACCOUNT, NEEDED - 1n, NEEDED, CAP - 1n, CAP]) {
      const r = rig()
      r.eth.world.gas = 28_000
      r.eth.world.coin = amount + gas
      const offered = (await planned([r.facilitator], [{ asset: ETH, balance: amount + gas }], plan, true)).routes.length > 0
      const refused = await refusalOf(r.executor().start(await r.confirm(ask(ETH, amount), PAYEE), r.signal))
      expect(offered, `planner with ${String(gas)} wei`).toBe(gas >= CAP)
      expect(refused === undefined, `executor with ${String(gas)} wei`).toBe(gas >= NEEDED)
      if (offered) expect(refused).toBeUndefined()
      if (refused !== undefined) {
        expect(refused).toBeInstanceOf(FeeNotCovered)
        expect(refused.message).toMatch(WORDS)
        expect(r.eth.world.signs).toBe(0)
      }
    }
  })

  it('is offered to an account at a plain transfer, and the executor then signs it', async () => {
    for (const gas of [ACCOUNT - 1n, ACCOUNT]) {
      const r = rig()
      r.eth.world.coin = amount + gas
      expect((await planned([r.facilitator], [{ asset: ETH, balance: amount + gas }], plan, false)).routes.length > 0).toBe(gas >= ACCOUNT)
      expect(await refusalOf(r.executor().start(await r.confirm(ask(ETH, amount), PAYEE), r.signal)) === undefined).toBe(gas >= ACCOUNT)
    }
  })

  it('is offered at the cap even when the payee needs more than the cap, and then ends before anything is signed', async () => {
    const r = rig()
    r.eth.world.gas = Number(150_000n) + 1
    r.eth.world.coin = amount + CAP
    expect((await planned([r.facilitator], [{ asset: ETH, balance: amount + CAP }], plan, true)).routes).toHaveLength(1)
    const refused = await refusalOf(r.executor().start(await r.confirm(ask(ETH, amount), PAYEE), r.signal))
    expect(refused?.kind).toBe('refused')
    expect(r.eth.world.signs).toBe(0)
    expect(r.eth.world.sent).toEqual([])
  })

  it('is offered at the cap when the code at the payee cannot be read, since a payment of one leg moves nothing before it is estimated', async () => {
    const r = rig()
    r.eth.world.coin = amount + CAP
    expect((await planned([r.facilitator], [{ asset: ETH, balance: amount + CAP }], plan, null)).routes).toHaveLength(1)
    expect((await planned([r.facilitator], [{ asset: ETH, balance: amount + CAP - 1n }], plan, null)).routes).toHaveLength(0)
  })
})

describe('a token to a payee', () => {
  const usdc = 25_000_000n
  const plan: PaymentAsk = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: USDC, amount: '25' }] }
  // The node estimates 80,000 for a first-time recipient: 100,000 signed. The planner reserves the cap, 150,000.
  const NEEDED = 100_000n * FEES.maxFeePerGas
  const CAP = 150_000n * FEES.maxFeePerGas

  it('is offered at the cap, not a wei under it, and the executor signs wherever it is offered', async () => {
    for (const ether of [NEEDED - 1n, NEEDED, CAP - 1n, CAP]) {
      const r = rig()
      r.eth.world.gas = 80_000
      r.eth.world.coin = ether
      r.eth.world.token = usdc
      const holdings: Holding[] = [{ asset: USDC, balance: usdc }, { asset: ETH, balance: ether }]
      const offered = (await planned([r.facilitator], holdings, plan)).routes.length > 0
      const refused = await refusalOf(r.executor().start(await r.confirm(ask(USDC, usdc), PAYEE), r.signal))
      expect(offered, `planner with ${String(ether)} wei`).toBe(ether >= CAP)
      expect(refused === undefined, `executor with ${String(ether)} wei`).toBe(ether >= NEEDED)
      if (offered) expect(refused).toBeUndefined()
    }
  })
})

describe('a fee that rises between the plan and the signature', () => {
  const amount = 500_000_000_000_000_000n
  const plan: PaymentAsk = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.5' }] }
  const held = amount + 26_250n * FEES.maxFeePerGas

  it('is not covered by what was offered, so the executor ends the leg before it signs, in words that name the network fee', async () => {
    const r = rig()
    r.eth.world.coin = held
    const before = await planned([r.facilitator], [{ asset: ETH, balance: held }], plan)
    expect(before.routes).toHaveLength(1)
    const leg = await r.confirm(ask(ETH, amount), PAYEE)
    r.eth.world.fees = { maxFeePerGas: FEES.maxFeePerGas * 2n, maxPriorityFeePerGas: FEES.maxPriorityFeePerGas }
    // At the dearer fee the same holding is no longer offered, and the leg already confirmed is refused by the executor in the same terms.
    const dearer = await planned([r.facilitator], [{ asset: ETH, balance: held }], plan)
    expect(dearer.routes).toEqual([])
    expect(dearer.feeShort).toEqual([{ asset: ETH, feeAsset: ETH }])
    const refused = await refusalOf(r.executor().start(leg, r.signal))
    expect(refused).toBeInstanceOf(FeeNotCovered)
    expect(refused?.message).toMatch(WORDS)
    expect(r.eth.world.signs).toBe(0)
  })
})

describe('a fee that rises before a later leg', () => {
  const amount = 500_000_000_000_000_000n
  const plan: PaymentAsk = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.5' }] }
  const FIRST_LEG_GAS = 1_000_000_000_000_000n
  const GAS = 26_250n * FEES.maxFeePerGas
  // The last leg is paid after a swap that takes minutes, at the fee of its own turn, so the plan reserves it above the fee it read.
  const RESERVE = withLaterLegMargin(GAS)
  const swap = quoter('swap', [pair(USDC, ETH)], (request) => [quoted(request, { input: 25_000_000n, network: { kind: 'gas', asset: ETH, amount: FIRST_LEG_GAS } })])

  const twoLegs = async (ether: bigint): Promise<number> => {
    const r = rig()
    const quoters = [swap as unknown as Facilitator, r.facilitator]
    return (await planned(quoters, [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: ether }], plan)).routes.filter((route) => route.legs.length === 2).length
  }

  /** What the plan keeps back for the second leg: the least Ether with which the planner offers the route, less what the first leg takes. */
  const reservedByPlanner = async (): Promise<bigint> => {
    let refused = FIRST_LEG_GAS
    let offered = FIRST_LEG_GAS + 4n * GAS
    expect(await twoLegs(refused), 'the first leg alone is not a route of two').toBe(0)
    expect(await twoLegs(offered), 'four fees are enough for a route of two').toBe(1)
    while (offered - refused > 1n) {
      const middle = (refused + offered) / 2n
      if (await twoLegs(middle) === 1) offered = middle
      else refused = middle
    }
    return offered - FIRST_LEG_GAS
  }

  it('is reserved above the fee read at plan, and not a wei under it', async () => {
    // The fee as the quote read it does not make the route: the plan keeps back more for a step that is paid minutes after the plan.
    expect(await twoLegs(FIRST_LEG_GAS + GAS)).toBe(0)
    expect(await twoLegs(FIRST_LEG_GAS + RESERVE)).toBe(1)
    expect(await twoLegs(FIRST_LEG_GAS + RESERVE - 1n)).toBe(0)
    expect(await reservedByPlanner()).toBe(RESERVE)
    expect(RESERVE).toBeGreaterThan(GAS)
  })

  it('is paid by the executor wherever the fee has risen within what the planner reserved, and refused above it before anything is signed', async () => {
    // After the first leg the paying address holds what the leg delivered and the Ether the plan kept back for this one, which the planner states, not this test.
    const reserved = await reservedByPlanner()
    const within = reserved / 26_250n
    expect(within, 'the reserve admits a fee above the one read').toBeGreaterThan(FEES.maxFeePerGas)
    for (const [maxFeePerGas, paid] of [[FEES.maxFeePerGas, true], [within, true], [within + 1n, false]] as const) {
      const r = rig()
      r.eth.world.coin = amount + reserved
      const leg = await r.confirm(ask(ETH, amount), PAYEE)
      r.eth.world.fees = { maxFeePerGas, maxPriorityFeePerGas: FEES.maxPriorityFeePerGas }
      const refused = await refusalOf(r.executor().start(leg, r.signal))
      expect(refused === undefined, `a fee cap of ${String(maxFeePerGas)} wei`).toBe(paid)
      if (!paid) {
        expect(refused).toBeInstanceOf(FeeNotCovered)
        expect(r.eth.world.signs).toBe(0)
      }
    }
  })
})

describe('a Bitcoin holding made of coins of both kinds', () => {
  const sats = 30_000
  const segwit = ownAddress(BIP84(0), 'p2wpkh')
  const taproot = ownAddress(BIP86(0), 'p2tr')

  it('is no holding a payment can use: the planner prices none of it, and the wallet\'s own build refuses it', async () => {
    const money = btcMoneyOver(async (fn, args) => await Promise.resolve(fn === 'estimateFees' ? { fast: 10 } : [{ txid: String(args[0]) === taproot ? 'aa'.repeat(32) : 'bb'.repeat(32), index: 0, sats, height: 1 }]))
    const most = async (...addresses: string[]): Promise<bigint | undefined> => await mostOf(money, { asset: BITCOIN_ASSET, feeRate: 10, sources: addresses.map((address) => ({ path: 'm', address })) })
    expect(await most(segwit, taproot)).toBeUndefined()
    expect(await most(segwit)).toBe(BigInt(sats - (11 + 43 + 68) * 10))

    // The build the executor calls, not a fake: it spends only from addresses of the kind of the one it pays from.
    const funded = new Map<string, Uint8Array>()
    const coin = (address: string, path: string, kind: 'p2wpkh' | 'p2tr', salt: number): BuildInput['coins'][number] => {
      const made = funding([{ script: ownScript(path, kind), amount: BigInt(sats) }], salt)
      funded.set(made.txid, made.raw)
      return { txid: made.txid, index: 0, sats, address }
    }
    const coins = [coin(segwit, BIP84(0), 'p2wpkh', 101), coin(taproot, BIP86(0), 'p2tr', 102)]
    const deps: BuildDeps = { publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: async (txid) => funded.get(txid) ?? null }
    const input = (chosen: BuildInput['coins']): BuildInput => ({ recipients: [{ script: decodeAddress(ownAddress(BIP84(900), 'p2wpkh'))?.script ?? new Uint8Array(), amount: 20_000n }], data: null, feeRate: 10, coins: chosen })
    expect(await buildTransaction(input(coins), BIP84(0), 'mainnet', deps)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect((await buildTransaction(input([coins[0] as BuildInput['coins'][number]]), BIP84(0), 'mainnet', deps)).ok).toBe(true)
  })
})
