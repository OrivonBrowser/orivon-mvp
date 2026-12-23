import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { TRANSFER_ENTRY_ROW, TRANSFER_ID } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import { createTransferRow } from '../../../packages/wallet/transfer/transfer-row.js'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { composeRoutes } from '../../../payments/compose.js'
import { ASK, BTC as BTC_ASSET, ETH as ETH_ASSET, hold, NOW as PLAN_NOW, pair, quoted, quoter, SUPPORTED, USDC } from '../../../payments/tests/fixtures.js'
import { MULTICALL3 } from '../../../wallet/eth/eth-token-calls.js'
import { MAX_OWN_INDEXES, allocateGroup, emptyTriageState } from '../../../wallet/address-groups.js'
import { createWalletBalances } from '../../wallet/balances.js'
import { AddressAwaitsAnswer } from '../../wallet/site-nonces.js'
import { paymentsFreshBitcoin, paymentsSpendableAddresses } from '../../wallet/bitcoin-own-coins.js'
import { walletFixture } from '../../wallet/tests/wallet-fixture.js'
import { firstHoldingsAccount } from '../holdings.js'
import { publishWalletReaders } from '../../wallet/wallet-readers.js'
import { PINNED_TOKENS } from '../../../wallet/eth/tokens.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { PAYMENT_KEY } from '../facilitator-registry.js'
import { createPaymentsServices, refundAddressOf, storedRules } from '../payments-subsystem.js'
import { UNCONFIRMED_HOLD_MS } from '../site-nonces.js'
import type { PaymentsOptions, PaymentsServices } from '../payments-subsystem.js'

const SITE = 'https://shop.eth'
const ACCEPT = (): undefined => undefined
const NEVER_STOPPED = new AbortController().signal
const direct: IntegrationEntry = TRANSFER_ENTRY_ROW
function services (over: Partial<PaymentsOptions> = {}) {
  const asked: Array<{ principal: string, code: string, fn: string, onBehalfOf?: string }> = []
  const options: PaymentsOptions = {
    privateSession: false,
    entries: () => [direct],
    callInternal: () => (async (principal: string, code: string, fn: string, args: readonly unknown[], callOptions: { onBehalfOf?: string }) => {
      asked.push({ principal, code, fn, ...(callOptions.onBehalfOf === undefined ? {} : { onBehalfOf: callOptions.onBehalfOf }) })
      // The wallet's transfer integration answers in place of its Worker, over a node on mainnet.
      if (code === 'FACILITATOR_0_2') {
        const row = createTransferRow(() => 1_800_000_000_000)
        return await (row[fn] as (...given: unknown[]) => Promise<unknown>)({ use: async () => ({ chainId: async () => ({ value: 1, proven: false }) }) }, ...args)
      }
      if (fn === 'chainId') return 1
      if (fn === 'gasPrice') return '0x77359400'
      if (fn === 'maxPriorityFeePerGas') return '0x3b9aca00'
      if (fn === 'estimateFees') return { fastest: 20, fast: 12, normal: 8, economy: 1 }
      throw fail('unavailable', 'no')
    }) as never,
    provenRead: () => undefined,
    readers: () => undefined,
    triage: emptyTriageState,
    testNetworks: () => false,
    receiptsProvable: () => true,
    now: () => 1_800_000_000_000,
    monotonic: () => 0,
    ...over
  }
  return { services: createPaymentsServices(options), asked }
}

describe('the payments services', () => {
  it('ships no built-in row of the payment type: every payment integration is added as a stranger\'s is', () => {
    expect(describeBuiltins({ modules: [] }).filter((row) => row.type === 'payment')).toEqual([])
  })

  describe('a leg of an installed facilitator', () => {
    const ID = 'https://boltz.orivon.eth#swap'
    const row: IntegrationEntry = { id: ID, type: 'payment', key: PAYMENT_KEY, builtIn: false, name: 'Boltz', origin: 'https://boltz.orivon.eth', scope: 'browser', state: 'on', order: 1, installedAt: 0 }

    it('has the executor its stored legs name whether or not its row is there, with the step a person signs later', () => {
      for (const entries of [[direct, row], [direct, { ...row, state: 'off' as const }], [direct]]) {
        const executor = services({ entries: () => entries }).services.executorFor(ID)
        expect(executor?.id).toBe('facilitator-channel')
        expect(executor?.refund).toBeTypeOf('function')
      }
      expect(services().services.executorFor('builtin:boltz-swap')).toBeUndefined()
      expect(services({ privateSession: true }).services.executorFor(ID)).toBeUndefined()
    })

    it('names the integration it waits for while its row is off or gone, and none while it is on', () => {
      expect(services({ entries: () => [direct, row] }).services.awayOf(ID)).toBeUndefined()
      expect(services({ entries: () => [direct, { ...row, state: 'off' }] }).services.awayOf(ID)).toEqual({ site: 'boltz.orivon.eth', off: true })
      expect(services().services.awayOf(ID)).toEqual({ site: 'boltz.orivon.eth', off: false })
      expect(services().services.awayOf(TRANSFER_ID)).toBeUndefined()
    })
  })

  it('offers the added transfer integration, whose quote reads the chain and the fees as the payments principal for the paying site', async () => {
    const r = services()
    const [facilitator] = r.services.facilitators(SITE)
    expect(facilitator?.id).toBe(TRANSFER_ID)
    const quoted = await facilitator?.quote({ from: { code: 'ETH_0_1', asset: 'ETH' }, to: { code: 'ETH_0_1', asset: 'ETH' }, amount: 10n ** 17n })
    expect(quoted).toHaveLength(1)
    const btc = await facilitator?.quote({ from: { code: 'BTC_0_1', asset: 'BTC' }, to: { code: 'BTC_0_1', asset: 'BTC' }, amount: 1000n })
    expect(btc).toHaveLength(1)
    expect(r.asked.length).toBeGreaterThan(2)
    for (const call of r.asked) expect(call).toMatchObject({ principal: 'internal:payments', onBehalfOf: SITE })
    expect(r.services.supportedAssets().map((entry) => entry.asset.asset)).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'BTC'])
    expect(r.services.executorFor(TRANSFER_ID)?.id).toBe('facilitator-channel')
    expect(r.services.executorFor('builtin:other')).toBeUndefined()
  })

  it('offers no route while the standards have not started: the quote fails and nothing is asked', async () => {
    const r = services({ callInternal: () => undefined })
    const [facilitator] = r.services.facilitators(SITE)
    await expect(facilitator?.quote({ from: { code: 'ETH_0_1', asset: 'ETH' }, to: { code: 'ETH_0_1', asset: 'ETH' }, amount: 1n })).rejects.toThrow('the standards have not started')
    expect(r.asked).toEqual([])
  })

  it('offers the Sepolia assets only while test networks are on', () => {
    let on = false
    const r = services({ testNetworks: () => on })
    expect(r.services.supportedAssets().some((entry) => entry.asset.asset.endsWith('@sepolia'))).toBe(false)
    on = true
    expect(r.services.supportedAssets().map((entry) => entry.asset.asset)).toContain('USDC@sepolia')
  })

  it('has no route in a private session: no facilitator, no holding, no executor, and nothing asked', async () => {
    const r = services({ privateSession: true })
    expect(r.services.facilitators(SITE)).toEqual([])
    expect(r.services.supportedAssets()).toEqual([])
    expect(await r.services.holdings(SITE)).toEqual([])
    expect(r.services.executorFor(TRANSFER_ID)).toBeUndefined()
    expect(r.asked).toEqual([])
  })

  it('names the executors a stored leg may hold, and hands the ports of a site its own', () => {
    const r = services()
    expect([...r.services.executorIds()].sort()).toEqual(['facilitator-channel'])
    expect(r.services.portsFor(SITE)).not.toBe(r.services.portsFor('https://other.eth'))
  })

  it('has no route when the person turned the transfer integration off', () => {
    const r = services({ entries: () => [{ ...direct, state: 'off' }] })
    expect(r.services.facilitators(SITE)).toEqual([])
  })
})

describe('the rules the runner judges by when none are provided', () => {
  it('are the ones the person stored, read at each call, and none before the payments start', () => {
    let started: PaymentsServices | undefined
    const source = storedRules(() => started)
    expect(source.rules().ethereum).toEqual([])
    started = services().services
    started.ruleSettings.set('ethereum', 'never-custodial', { kind: 'never-custodial' })
    expect(source.rules().ethereum).toEqual([{ kind: 'never-custodial' }])
    started.ruleSettings.set('ethereum', 'never-custodial', undefined)
    expect(source.rules().ethereum).toEqual([])
  })

  it('price only a fee of nothing, so a max-fee rule is broken by a fee it cannot price', () => {
    const context = storedRules(() => undefined).ruleContext({ symbol: 'ETH', decimals: 18 })
    expect(context.priceFee({ amount: 0n } as never)).toBe(0n)
    expect(context.priceFee({ amount: 21_000n } as never)).toBeUndefined()
  })
})

describe('the address a refund asks the wallet for', () => {
  it('is a fresh address of the person\'s own with its path, and the words of why when the wallet is not started or gave none', async () => {
    expect(await refundAddressOf(() => undefined)(NEVER_STOPPED)).toEqual({ ok: false, reason: 'the wallet is not started' })
    const wallet = await walletFixture()
    const readers = { service: wallet.service, balances: createWalletBalances({} as never) }
    const first = await refundAddressOf(() => readers)(NEVER_STOPPED)
    expect(first).toMatchObject({ ok: true, path: "m/84'/0'/0'/0/1" })
    for (let taken = 1; taken < MAX_OWN_INDEXES; taken++) expect(await refundAddressOf(() => readers)(NEVER_STOPPED)).toMatchObject({ ok: true })
    const atCap = await refundAddressOf(() => readers)(NEVER_STOPPED)
    expect(atCap).toEqual({ ok: false, reason: `the wallet already keeps ${String(MAX_OWN_INDEXES)} addresses of its own for refunds, the most its balance reads` })
  })
})

describe('what the person holds for a payment, after a refund went to an address of their own', () => {
  it('counts the refund\'s coins beside the payment address\'s and its change, so the planner funds a route from them, and the wallet\'s total reads the refund\'s too', async () => {
    const wallet = await walletFixture()
    expect(await wallet.service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    expect(wallet.triage.edit((state) => allocateGroup(state, { id: 'site', label: 'site', codes: ['BTC_0_1'] }))).toMatchObject({ ok: true })
    const refund = await paymentsFreshBitcoin(wallet.service)(ACCEPT, NEVER_STOPPED)
    const own = await paymentsSpendableAddresses(wallet.service)()
    if (!refund.ok || own === null) throw new Error('the wallet gave no addresses')
    expect(refund.path).toBe("m/84'/0'/0'/0/21")
    const coins = new Map<string, number>([[own[0] as string, 40_000], [own[1] as string, 7_000], [refund.address, 900_000]])
    const callInternal = (async (_principal: string, code: string, fn: string, args: readonly unknown[]) => {
      if (code === 'BTC_NET_0_1_READONLY' && fn === 'getUTXOs') {
        const sats = coins.get(String(args[0]))
        return sats === undefined ? [] : [{ txid: 'ab'.repeat(32), index: 0, sats, height: 1 }]
      }
      if (fn === 'getBalance') return '0x0'
      throw fail('unavailable', 'no')
    }) as never
    const balances = createWalletBalances({
      nodesFor: (code) => [{ id: code === 'ETH_NET_0_1' ? 'light' : 'esplora', name: 'node' }],
      callInternal,
      provenRead: async () => ({ value: '0x0', proven: true, block: 1 }),
      levelOf: () => null,
      now: () => 1_800_000_000_000
    })
    const readers = { service: wallet.service, balances }
    publishWalletReaders(readers)
    try {
      const r = services({ readers: () => readers, callInternal: () => callInternal, triage: wallet.triage.state })
      const held = await r.services.holdings(SITE)
      expect(held).toEqual([{ asset: { code: 'BTC_0_1', asset: 'BTC' }, balance: 947_000n, coins: { kind: 'p2wpkh', sats: [900_000, 40_000, 7_000] } }])

      const account = await firstHoldingsAccount(wallet.service)
      if (account === undefined) throw new Error('no account')
      const popover = await balances.read({ principal: 'internal:wallet', accountKey: account.accountKey, network: 'mainnet', triage: wallet.triage.state(), derive: account.derive })
      // The wallet's total reads the receive addresses, the refund's among them; the change address is spendable and is not one of them.
      expect(popover.bitcoin).toMatchObject({ state: 'ready', units: 940_000n })

      const route = (): ReturnType<typeof quoter> => quoter('thorchain', [pair(BTC_ASSET, USDC)], (request) => [quoted(request, { input: 100_000n })])
      const planned = async (holdings: typeof held) => (await composeRoutes({ ask: ASK, supported: SUPPORTED, now: PLAN_NOW, quoters: [route()], holdings })).routes
      expect((await planned(held)).length).toBeGreaterThan(0)
      expect(await planned([hold(BTC_ASSET, 47_000n)])).toEqual([])
    } finally {
      publishWalletReaders(undefined)
    }
  })

  it('counts no more of thirty small refund coins than one payment can prove and fit, so no route is offered that the build would refuse, and gives each node read its own deadline', async () => {
    const wallet = await walletFixture()
    expect(await wallet.service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const refunds: string[] = []
    for (let taken = 0; taken < 30; taken += 1) {
      const fresh = await paymentsFreshBitcoin(wallet.service)(ACCEPT, NEVER_STOPPED)
      if (!fresh.ok) throw new Error(fresh.reason)
      refunds.push(fresh.address)
    }
    const sats = new Map(refunds.map((address, at) => [address, 10_000 + at * 100] as const))
    const signals: AbortSignal[] = []
    const callInternal = (async (_principal: string, code: string, fn: string, args: readonly unknown[], options: { signal?: AbortSignal }) => {
      if (code === 'BTC_NET_0_1_READONLY' && fn === 'getUTXOs') {
        if (options.signal !== undefined) signals.push(options.signal)
        const found = sats.get(String(args[0]))
        return found === undefined ? [] : [{ txid: String(refunds.indexOf(String(args[0])) + 1).padStart(64, '0'), index: 0, sats: found, height: 1 }]
      }
      if (fn === 'getBalance') return '0x0'
      throw fail('unavailable', 'no')
    }) as never
    const balances = createWalletBalances({
      nodesFor: (code) => [{ id: code === 'ETH_NET_0_1' ? 'light' : 'esplora', name: 'node' }],
      callInternal,
      provenRead: async () => ({ value: '0x0', proven: true, block: 1 }),
      levelOf: () => null,
      now: () => 1_800_000_000_000
    })
    const readers = { service: wallet.service, balances }
    publishWalletReaders(readers)
    try {
      const r = services({ readers: () => readers, callInternal: () => callInternal, triage: wallet.triage.state })
      const held = await r.services.holdings(SITE)
      const largest = [...sats.values()].sort((a, b) => b - a).slice(0, 25).reduce((sum, value) => sum + BigInt(value), 0n)
      expect(held).toEqual([{ asset: { code: 'BTC_0_1', asset: 'BTC' }, balance: largest, coins: { kind: 'p2wpkh', sats: [...sats.values()].sort((a, b) => b - a).slice(0, 25) } }])
      expect(new Set(signals).size).toBe(signals.length)
      expect(signals.length).toBeGreaterThanOrEqual(32)

      const route = (input: bigint): ReturnType<typeof quoter> => quoter('thorchain', [pair(BTC_ASSET, USDC)], (request) => [quoted(request, { input })])
      const planned = async (input: bigint) => (await composeRoutes({ ask: ASK, supported: SUPPORTED, now: PLAN_NOW, quoters: [route(input)], holdings: held })).routes
      expect((await planned(largest)).length).toBeGreaterThan(0)
      expect(await planned(largest + 1n)).toEqual([])
    } finally {
      publishWalletReaders(undefined)
    }
  })

  it('gives the whole read of the coins one budget: refund addresses that a slow node has not answered by then hold nothing, and the paying address\'s own coins are held', async () => {
    const wallet = await walletFixture()
    expect(await wallet.service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const indexes = Array.from({ length: 80 }, (_, at) => at + 1)
    expect(wallet.triage.edit((state) => ({ ok: true, state: { ...state, ownIndexes: { BTC_0_1: indexes } } }))).toMatchObject({ ok: true })
    const paying = (await paymentsSpendableAddresses(wallet.service)())?.slice(0, 2)
    if (paying === undefined) throw new Error('the wallet gave no addresses')
    let asked = 0
    let answered = 0
    let askedAfterTheBudget = 0
    const callInternal = (async (_principal: string, code: string, fn: string, args: readonly unknown[], options: { signal?: AbortSignal }) => {
      if (code === 'BTC_NET_0_1_READONLY' && fn === 'getUTXOs') {
        // The paying address and its change address answer at once; a refund address takes 100 ms, and gives up when the caller does.
        const slow = !paying.includes(String(args[0]))
        if (slow) {
          asked += 1
          if (options.signal?.aborted === true) {
            askedAfterTheBudget += 1
            throw fail('closed', 'stopped')
          }
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 100)
            options.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(fail('closed', 'stopped')) }, { once: true })
          })
          answered += 1
          return []
        }
        return args[0] === paying[0] ? [{ txid: 'ab'.repeat(32), index: 0, sats: 40_000, height: 1 }] : []
      }
      if (fn === 'getBalance') return '0x0'
      throw fail('unavailable', 'no')
    }) as never
    const balances = createWalletBalances({
      nodesFor: (code) => [{ id: code === 'ETH_NET_0_1' ? 'light' : 'esplora', name: 'node' }],
      callInternal,
      provenRead: async () => ({ value: '0x0', proven: true, block: 1 }),
      levelOf: () => null,
      now: () => 1_800_000_000_000
    })
    const readers = { service: wallet.service, balances }
    publishWalletReaders(readers)
    try {
      // 80 refund addresses at 100 ms, four at a time, would take two seconds: the budget of the whole read is a quarter of that.
      const r = services({ readers: () => readers, callInternal: () => callInternal, triage: wallet.triage.state, bitcoinReadMs: 500 })
      const held = await r.services.holdings(SITE)
      expect(held).toEqual([{ asset: { code: 'BTC_0_1', asset: 'BTC' }, balance: 40_000n, coins: { kind: 'p2wpkh', sats: [40_000] } }])
      // One budget for the whole read is told by what the read did, not by how long it took: with a budget of its own for each call, every refund read would be
      // given a fresh signal and answered, and with the whole read's budget the reads that came after it ran out were asked with a signal already aborted.
      // However slow the machine, the budget is spent before the 80 reads are done, and each of the reads is asked.
      expect(asked).toBeGreaterThan(0)
      expect(answered).toBeLessThan(80)
      expect(askedAfterTheBudget).toBeGreaterThan(0)
    } finally {
      publishWalletReaders(undefined)
    }
  })
})

describe('the nonces a site\'s transaction takes from the payments', () => {
  const request = (signal: AbortSignal) => ({ chainId: 1, origin: SITE, address: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', latest: async () => 4, signal, waiting: () => {} })
  const waits = async (work: Promise<unknown>): Promise<boolean> => await Promise.race([work.then(() => false, () => false), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(true) }, 30) })])

  it('are held on the clock of the ledger they are taken from, so a second transaction waits for the first\'s sheet, and takes its nonce when the sheet ends, while a series is told at once', async () => {
    const { services: made } = services({ now: () => 1_800_000_000_000, monotonic: () => 5 })
    const first = await made.siteNonces.claim(request(new AbortController().signal))
    expect(first.nonce).toBe(4)
    await expect(made.siteNonces.claim({ ...request(new AbortController().signal), sendsLater: true })).rejects.toBeInstanceOf(AddressAwaitsAnswer)
    const second = made.siteNonces.claim(request(new AbortController().signal))
    expect(await waits(second)).toBe(true)
    first.unsigned()
    expect((await second).nonce).toBe(4)
  })

  it('last as long as they were asked to on the ledger\'s clock, whatever the wall clock reads: the wall clock leaping ends none, the monotonic one passing the bound ends them', async () => {
    const clocks = { wall: 1_800_000_000_000, mono: 5 }
    const node = (async (_principal: string, _code: string, fn: string) => { if (fn === 'getTransactionCount') return 4; throw fail('unavailable', 'no') }) as never
    const { services: made } = services({ now: () => clocks.wall, monotonic: () => clocks.mono, callInternal: () => node })
    const first = await made.siteNonces.claim(request(new AbortController().signal))
    const series = (): Promise<unknown> => made.siteNonces.claim({ ...request(new AbortController().signal), sendsLater: true })
    await expect(series()).rejects.toBeInstanceOf(AddressAwaitsAnswer)
    clocks.wall += 10 * UNCONFIRMED_HOLD_MS
    await expect(series()).rejects.toBeInstanceOf(AddressAwaitsAnswer)
    first.signed()
    clocks.wall += 10 * UNCONFIRMED_HOLD_MS
    const signed = new AbortController()
    const behind = made.siteNonces.claim(request(signed.signal))
    expect(await waits(behind)).toBe(true)
    signed.abort()
    await behind.catch(() => undefined)
    clocks.mono += UNCONFIRMED_HOLD_MS
    const third = await made.siteNonces.claim(request(new AbortController().signal))
    expect(third.nonce).toBe(4)
  })

  it('hold the address of an open sheet for as long as it is open, on neither clock: neither the wall clock leaping nor the monotonic clock passing the grace of a signature ends it, the end of the sheet does', async () => {
    const clocks = { wall: 1_800_000_000_000, mono: 5 }
    const { services: made } = services({ now: () => clocks.wall, monotonic: () => clocks.mono })
    const first = await made.siteNonces.claim(request(new AbortController().signal))
    clocks.wall += 10 * UNCONFIRMED_HOLD_MS
    clocks.mono += 10 * UNCONFIRMED_HOLD_MS
    await expect(made.siteNonces.claim({ ...request(new AbortController().signal), sendsLater: true })).rejects.toBeInstanceOf(AddressAwaitsAnswer)
    const second = made.siteNonces.claim(request(new AbortController().signal))
    expect(await waits(second)).toBe(true)
    first.unsigned()
    expect((await second).nonce).toBe(4)
  })

  it('ask the node, as the payments do and for the site, whether a block has the nonce of a transaction signed and not told over', async () => {
    const clocks = { count: 4 }
    const asked: Array<{ principal: string, code: string, fn: string, onBehalfOf?: string }> = []
    const callInternal = (async (principal: string, code: string, fn: string, _args: readonly unknown[], callOptions: { onBehalfOf?: string }) => {
      asked.push({ principal, code, fn, ...(callOptions.onBehalfOf === undefined ? {} : { onBehalfOf: callOptions.onBehalfOf }) })
      if (fn === 'getTransactionCount') return clocks.count
      throw fail('unavailable', 'no')
    }) as never
    const { services: made } = services({ now: () => 1_800_000_000_000, monotonic: () => 5, callInternal: () => callInternal })
    const first = await made.siteNonces.claim(request(new AbortController().signal))
    first.signed()
    const waiting = new AbortController()
    const second = made.siteNonces.claim(request(waiting.signal))
    expect(await waits(second)).toBe(true)
    clocks.count = 5
    waiting.abort()
    await second.catch(() => undefined)
    const timed = made.siteNonces.claim({ ...request(new AbortController().signal), latest: async () => clocks.count })
    expect(await waits(timed)).toBe(false)
    expect((await timed).nonce).toBe(5)
    expect(asked.length).toBeGreaterThan(0)
    for (const call of asked) expect(call).toEqual({ principal: PAYMENTS_PRINCIPAL, code: 'ETH_NET_0_1_READONLY', fn: 'getTransactionCount', onBehalfOf: SITE })
  })
})

describe('what the person holds in Ether for a payment', () => {
  const PAYING = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
  const SECOND = '0x1111111111111111111111111111111111111111'
  const USDC_CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
  const asked: Array<{ code: string, fn: string, args: readonly unknown[] }> = []

  /** A node that holds Ether and USDC at the two addresses it is told of, answers on the chain it is told, and shows the wallet the paying address first. */
  const node = (held: { readonly chain?: number, readonly ether: Record<string, bigint>, readonly usdc?: Record<string, bigint> }) => (async (_principal: string, code: string, fn: string, args: readonly unknown[]) => {
    asked.push({ code, fn, args })
    if (code === 'ETH_0_1' && fn === 'getAddresses') return [PAYING]
    if (code === 'BTC_NET_0_1_READONLY' && fn === 'getUTXOs') return []
    if (code !== 'ETH_NET_0_1_READONLY') throw fail('unavailable', 'no')
    if (fn === 'chainId') return held.chain ?? 1
    if (fn === 'getBalance') return `0x${(held.ether[String(args[0])] ?? 0n).toString(16)}`
    if (fn === 'call') {
      const { data, to } = args[0] as { data: Uint8Array, to: string }
      if (to.toLowerCase() !== USDC_CONTRACT.toLowerCase()) return { data: new Uint8Array(32) }
      const holder = `0x${Array.from(data.slice(-20), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
      const units = Object.entries(held.usdc ?? {}).find(([address]) => address.toLowerCase() === holder)?.[1] ?? 0n
      return { data: Uint8Array.from({ length: 32 }, (_, at) => Number((units >> BigInt(8 * (31 - at))) & 0xffn)) }
    }
    throw fail('unavailable', 'no')
  }) as never

  async function held (answer: ReturnType<typeof node>, over: Partial<PaymentsOptions> = {}) {
    const wallet = await walletFixture()
    const readers = { service: wallet.service, balances: createWalletBalances({} as never) }
    publishWalletReaders(readers)
    try {
      return await services({ readers: () => readers, callInternal: () => answer, triage: wallet.triage.state, ...over }).services.holdings(SITE)
    } finally {
      publishWalletReaders(undefined)
    }
  }

  it('is the Ether and the tokens of the address every payment is paid from, and not the sum over the main addresses, which a payment cannot spend', async () => {
    asked.length = 0
    const holdings = await held(node({ ether: { [PAYING]: 3n * 10n ** 15n, [SECOND]: 10n ** 18n }, usdc: { [PAYING]: 7_000_000n, [SECOND]: 90_000_000n } }))
    expect(holdings).toEqual([
      { asset: { code: 'ETH_0_1', asset: 'ETH' }, balance: 3n * 10n ** 15n },
      { asset: { code: 'ETH_0_1', asset: 'USDC' }, balance: 7_000_000n }
    ])
    // Only the paying address is asked, and by the reads an executor makes at its turn: one burst of a few reads, never the twenty addresses of the popover.
    const balances = asked.filter((call) => call.fn === 'getBalance')
    expect(balances.map((call) => call.args[0])).toEqual([PAYING])
  })

  it('leaves out Ether that sits at another address of the person\'s only, so a route that needs it at the paying address is not offered', async () => {
    asked.length = 0
    const holdings = await held(node({ ether: { [PAYING]: 0n, [SECOND]: 10n ** 16n } }))
    expect(holdings).toEqual([])
    // A route of Bitcoin into Ether and then the Ether to the payee needs the gas of its second leg at the paying address, where there is none.
    const toEther = quoter('swap', [pair(BTC_ASSET, ETH_ASSET)], (request) => [quoted(request, { input: 100_000n, network: { kind: 'bitcoin', rate: 10 } })])
    const payment = quoter('pay', [pair(ETH_ASSET, ETH_ASSET)], (request) => [quoted(request, { mechanism: 'transfer', input: request.amount, network: { kind: 'gas', asset: ETH_ASSET, amount: 10n ** 15n } })], ['transfer'])
    const plan = async (ether: readonly typeof holdings[number][]) => (await composeRoutes({ ask: { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH_ASSET, amount: '0.1' }] }, supported: SUPPORTED, now: PLAN_NOW, quoters: [toEther, payment], holdings: [hold(BTC_ASSET, 1_000_000n), ...ether], payeeHasCode: async () => false })).routes.map((route) => route.legs.length).sort()
    expect(await plan(holdings)).toEqual([1])
    const paid = await held(node({ ether: { [PAYING]: 10n ** 16n, [SECOND]: 0n } }))
    expect(await plan(paid)).toEqual([1, 2])
  })

  it('reads the paying address from the wallet itself, through the same door a payment signs from, for a tab and for a background read', async () => {
    const wallet = await walletFixture()
    wallet.newTab(4)
    const ports = services({ callInternal: () => wallet.router.callInternal as never }).services.portsFor(SITE)
    expect(await ports.eth.address({ origin: SITE, sender: 4 }, NEVER_STOPPED)).toBe(PAYING)
    expect(await ports.eth.address({ origin: SITE, background: true }, NEVER_STOPPED)).toBe(PAYING)
  })

  it('counts what the wallet\'s own first address holds, so the address the holdings read and the address a payment signs from are one', async () => {
    const wallet = await walletFixture()
    const nodeAnswer = node({ ether: { [PAYING]: 3n * 10n ** 15n, [SECOND]: 10n ** 18n } })
    const both = (async (principal: string, code: string, fn: string, args: readonly unknown[], options: unknown) =>
      code === 'ETH_0_1' ? await wallet.router.callInternal(principal, code, fn, args, options as never) : await (nodeAnswer as unknown as (...call: unknown[]) => Promise<unknown>)(principal, code, fn, args)) as never
    const readers = { service: wallet.service, balances: createWalletBalances({} as never) }
    publishWalletReaders(readers)
    try {
      const holdings = await services({ readers: () => readers, callInternal: () => both, triage: wallet.triage.state }).services.holdings(SITE)
      expect(holdings).toEqual([{ asset: { code: 'ETH_0_1', asset: 'ETH' }, balance: 3n * 10n ** 15n }])
    } finally {
      publishWalletReaders(undefined)
    }
  })

  it('asks the light client for the code of a payee on the network it is told, and for mainnet by none', async () => {
    const reads: Array<{ fn: string, network?: string }> = []
    const r = services({
      provenRead: () => async (fn, _args, options) => {
        reads.push({ fn, ...(options.network === undefined ? {} : { network: options.network }) })
        return { value: new Uint8Array(), proven: true, block: 1 }
      }
    })
    expect(await r.services.codeAt(SITE, '0x2222222222222222222222222222222222222222', 'sepolia', NEVER_STOPPED)).toBe(false)
    expect(await r.services.codeAt(SITE, '0x2222222222222222222222222222222222222222', 'mainnet', NEVER_STOPPED)).toBe(false)
    expect(reads).toEqual([{ fn: 'getCode', network: 'sepolia' }, { fn: 'getCode' }])
  })

  it('says nothing is known of a payee whose code the light client could not read', async () => {
    const r = services({ provenRead: () => async () => { throw fail('unavailable', 'no') } })
    expect(await r.services.codeAt(SITE, '0x2222222222222222222222222222222222222222', 'sepolia', NEVER_STOPPED)).toBeNull()
  })

  it('holds no Ether when the wallet\'s Ethereum reads are on another chain than the network, since the balance read would be that chain\'s', async () => {
    expect(await held(node({ chain: 11155111, ether: { [PAYING]: 10n ** 18n } }))).toEqual([])
    expect(await held(node({ chain: 11155111, ether: { [PAYING]: 10n ** 18n } }), { testNetworks: () => true })).toEqual([{ asset: { code: 'ETH_0_1', asset: 'ETH@sepolia' }, balance: 10n ** 18n }])
  })
})
