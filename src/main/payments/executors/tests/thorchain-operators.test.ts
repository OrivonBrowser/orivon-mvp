// A THORChain deposit is signed only on a vault two independent THORNode operators name. The executor is run over the real quorum client with two
// operators' answers canned, so what is proved is the whole path from the answers to the signature: nothing is built or signed on a
// disagreement, an operator that does not answer, a pause either reports, or a vault only one operator vouches for.
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { createThornodeQuorum } from '../../../../payments/clients/thornode-quorum.js'
import type { SwapQuote, ThornodeFetch } from '../../../../payments/clients/thornode.js'
import { BTC_DESTINATION, BTC_VAULT, ETH_DESTINATION, ETH_VAULT, ROUTER, vault } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { LegError } from '../executor.js'
import { PortError } from '../ports.js'
import type { ThorchainState } from '../thorchain-state.js'
import { thorRig } from './thorchain-rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const OTHER_BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const OTHER_ETH = '0x5555555555555555555555555555555555555555'
const OTHER_ROUTER = '0x6666666666666666666666666666666666666666'
const WEI = 10n ** 17n
const SATS = 50_000n
const FIRST = 'https://first.test'
const SECOND = 'https://second.test'

interface Wire { readonly chain: string, readonly address: string, readonly router?: string, readonly halted?: boolean, readonly chain_trading_paused?: boolean, readonly gas_rate?: string }

const btc = (over: Partial<Wire> = {}): Wire => ({ chain: 'BTC', address: BTC_VAULT, ...over })
const eth = (over: Partial<Wire> = {}): Wire => ({ chain: 'ETH', address: ETH_VAULT, router: ROUTER, ...over })

const listed = (vaults: readonly Wire[]): Response => new Response(JSON.stringify(vaults.map((entry) => ({
  halted: false, global_trading_paused: false, chain_trading_paused: false, chain_lp_actions_paused: false, gas_rate: '3', gas_rate_units: 'satsperbyte', outbound_fee: '1000', dust_threshold: '1000', ...entry
}))))

type Reply = readonly Wire[] | 'down'

const wireQuote = (quote: SwapQuote, over: object = {}): Response => new Response(JSON.stringify({
  expected_amount_out: quote.expectedAmountOut.toString(),
  fees: { asset: quote.fees.asset, affiliate: '0', outbound: quote.fees.outbound.toString(), liquidity: quote.fees.liquidity.toString(), total: quote.fees.total.toString(), slippage_bps: 2, total_bps: 50 },
  expiry: Math.floor(quote.expiresAt / 1000),
  inbound_address: quote.inboundAddress,
  ...(quote.router === null ? {} : { router: quote.router }),
  memo: quote.memo,
  dust_threshold: '10000',
  recommended_min_amount_in: '26000',
  ...over
}))

/**
 * The ports of a rig whose vaults are what two operators answer. The quote is the rig's own node's, put on the wire by `quoteOf`: by default
 * the first operator answers it, and an operator for which `quoteOf` gives nothing answers 503.
 */
function twoOperators (r: ReturnType<typeof thorRig>, first: Reply, second: Reply, quoteOf: (operator: 'first' | 'second', quote: SwapQuote) => Response | undefined = (operator, quote) => operator === 'first' ? wireQuote(quote) : undefined): void {
  const fetch: ThornodeFetch = async (url) => {
    const operator = url.startsWith(FIRST) ? 'first' : 'second'
    const reply = operator === 'first' ? first : second
    if (reply === 'down') throw new Error('connection refused')
    if (url.includes('/thorchain/quote/swap')) {
      const asked = new URL(url).searchParams
      const destination = asked.get('destination')
      const quote = await r.node.reads.quote({ from: asked.get('from_asset') ?? '', to: asked.get('to_asset') ?? '', amount: BigInt(asked.get('amount') ?? '0'), ...(destination === null ? {} : { destination }) })
      return quoteOf(operator, quote) ?? new Response('busy', { status: 503 })
    }
    return listed(reply)
  }
  const quorum = createThornodeQuorum({ fetch, operators: [{ operator: 'First', endpoint: FIRST }, { operator: 'Second', endpoint: SECOND }] })
  r.ports.thornode.quote = async (request, signal) => await quorum.quote(request, signal === undefined ? {} : { signal })
  r.ports.thornode.inboundAddresses = async (signal) => await quorum.inboundAddresses(signal === undefined ? {} : { signal })
}

/** The vaults the rig's own node names, as already agreed or not by the operators it lists. */
function namedByRig (r: ReturnType<typeof thorRig>, vaults: ReturnType<typeof vault>[]): void {
  r.node.vaults = vaults
  r.ports.thornode.inboundAddresses = async () => await r.node.reads.inboundAddresses()
}

const fails = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

describe('a Bitcoin deposit to THORChain, on the vault two operators name', () => {
  const swap = { from: BITCOIN_ASSET, to: ETH, amount: WEI }

  it('is signed when both operators name the same vaults', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, ETH_DESTINATION)
    twoOperators(r, [btc(), eth()], [btc(), eth()])
    const state = await r.executor().start(leg, r.signal) as ThorchainState
    expect(state.phase).toBe('signed')
    expect(r.btc.world.signs).toBe(1)
    expect(state.expected.to).toBe(BTC_VAULT)
  })

  it('pays the fee rate the wallet asks, however high one operator says THORChain\'s is', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, ETH_DESTINATION)
    twoOperators(r, [btc({ gas_rate: '499' }), eth()], [btc(), eth()])
    const rates: number[] = []
    const build = r.ports.buildDeposit
    r.ports.buildDeposit = async (...call) => { rates.push(call[1]); return await build(...call) }
    const state = await r.executor().start(leg, r.signal) as ThorchainState
    expect(state.phase).toBe('signed')
    expect(rates).toEqual([r.btc.world.rate])
  })

  it('is refused when the quote comes from the second operator, because the first could not be reached for it, and names another vault than the operators agree on', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, ETH_DESTINATION)
    twoOperators(r, [btc(), eth()], [btc(), eth()], (operator, quote) => operator === 'first' ? undefined : wireQuote(quote, { inbound_address: OTHER_BTC }))
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    expect(r.btc.world.signs).toBe(0)
    // The same fallback naming the vault they agree on is taken.
    twoOperators(r, [btc(), eth()], [btc(), eth()], (operator, quote) => operator === 'first' ? undefined : wireQuote(quote))
    expect((await r.executor().start(leg, r.signal)).phase).toBe('signed')
  })

  it('is refused, with nothing built or signed, when the operators name different vaults', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, ETH_DESTINATION)
    twoOperators(r, [btc(), eth()], [btc({ address: OTHER_BTC }), eth()])
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    expect(r.chain.asked).toEqual([])
    expect(r.btc.world.signs).toBe(0)
  })

  it('is refused when one operator does not answer, and nothing is signed', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, ETH_DESTINATION)
    twoOperators(r, [btc(), eth()], 'down')
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('unavailable')
    expect(r.chain.asked).toEqual([])
    expect(r.btc.world.signs).toBe(0)
  })

  it.each([
    ['says the chain is halted', btc({ halted: true })],
    ['says trading on the chain is paused', btc({ chain_trading_paused: true })]
  ])('is refused when one operator %s', async (_name, paused) => {
    const r = thorRig()
    const leg = await r.confirm(swap, ETH_DESTINATION)
    twoOperators(r, [btc(), eth()], [paused, eth()])
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    expect(r.btc.world.signs).toBe(0)
  })

  it('is refused when the operators differ on the chain the swap pays out on', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, ETH_DESTINATION)
    twoOperators(r, [btc(), eth()], [btc(), eth({ address: OTHER_ETH })])
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    expect(r.btc.world.signs).toBe(0)
  })

  it('is refused on a vault only one operator vouches for, whatever else the answer says', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, ETH_DESTINATION)
    r.node.vaults = [vault('BTC', { agreedBy: ['First'] }), vault('ETH')]
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    r.node.vaults = [vault('BTC', { agreedBy: [] }), vault('ETH')]
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    r.node.vaults = [vault('BTC', { agreedBy: ['First', 'First'] }), vault('ETH')]
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    expect(r.btc.world.signs).toBe(0)
  })
})

describe('an Ether deposit to THORChain, on the vault and the router two operators name', () => {
  const swap = { from: ETH, to: BITCOIN_ASSET, amount: SATS }

  it('is signed when both operators name the same vaults and router', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, BTC_DESTINATION)
    twoOperators(r, [btc(), eth()], [btc(), eth()])
    expect((await r.executor().start(leg, r.signal)).phase).toBe('signed')
    expect(r.eth.world.signs).toBe(1)
  })

  it.each([
    ['the vault', [btc(), eth({ address: OTHER_ETH })]],
    ['the router', [btc(), eth({ router: OTHER_ROUTER })]],
    ['the vault of the chain it pays out on', [btc({ address: OTHER_BTC }), eth()]]
  ])('is refused, with nothing signed, when the operators differ on %s', async (_name, other) => {
    const r = thorRig()
    const leg = await r.confirm(swap, BTC_DESTINATION)
    twoOperators(r, [btc(), eth()], other)
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    expect(r.eth.world.signs).toBe(0)
  })

  it('is refused when one operator does not answer, and when one reports a pause', async () => {
    const r = thorRig()
    const leg = await r.confirm(swap, BTC_DESTINATION)
    twoOperators(r, 'down', [btc(), eth()])
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('unavailable')
    twoOperators(r, [btc(), eth()], [btc(), eth({ chain_trading_paused: true })])
    expect((await fails(r.executor().start(leg, r.signal))).kind).toBe('refused')
    expect(r.eth.world.signs).toBe(0)
  })
})

describe('a Bitcoin deposit held before it is sent, over two operators', () => {
  async function held () {
    const r = thorRig()
    const executor = r.executor()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    const state = await executor.start(leg, r.signal) as ThorchainState
    return { r, executor, state }
  }

  it('is sent while both operators still name the vault it pays', async () => {
    const { r, executor, state } = await held()
    twoOperators(r, [btc(), eth()], [btc(), eth()])
    expect((await executor.advance(state, r.signal)).phase).not.toBe('failed')
    expect(r.btc.world.sent).toHaveLength(1)
  })

  it('waits, with nothing sent, while the operators differ on the vault or one does not answer, and is sent once they agree', async () => {
    const { r, executor, state } = await held()
    twoOperators(r, [btc(), eth()], 'down')
    expect(await executor.advance(state, r.signal)).toEqual(state)
    twoOperators(r, [btc(), eth()], [btc({ address: OTHER_BTC }), eth()])
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.btc.world.sent).toHaveLength(0)
    twoOperators(r, [btc(), eth()], [btc(), eth()])
    expect((await executor.advance(state, r.signal)).phase).not.toBe('failed')
    expect(r.btc.world.sent).toHaveLength(1)
  })

  it('ends unsent once its validity has run out, even while the operators still differ', async () => {
    const { r, executor, state } = await held()
    twoOperators(r, [btc(), eth()], [btc({ address: OTHER_BTC }), eth()])
    r.clock.now += 11 * 60_000
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/too long ago/) })
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('is not sent once both operators name another vault, or one reports a pause on either chain of the swap', async () => {
    const { r, executor, state } = await held()
    for (const [name, first, second] of [
      ['another vault', [btc({ address: OTHER_BTC }), eth()], [btc({ address: OTHER_BTC }), eth()]],
      ['a pause on the deposit chain', [btc(), eth()], [btc({ chain_trading_paused: true }), eth()]],
      ['a pause on the payout chain', [btc(), eth()], [btc(), eth({ halted: true })]]
    ] as const) {
      twoOperators(r, first, second)
      expect((await executor.advance(state, r.signal)).phase, name).toBe('failed')
    }
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('is not sent on a vault only one operator vouches for, and waits for them', async () => {
    const { r, executor, state } = await held()
    r.node.vaults = [vault('BTC', { agreedBy: ['First'] }), vault('ETH')]
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.btc.world.sent).toHaveLength(0)
  })
})

describe('an Ethereum deposit held before it is sent, over two operators', () => {
  async function held (asset = ETH) {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: asset, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    return { r, executor, state }
  }

  it('is sent while both operators still name the vault and the router it pays', async () => {
    const { r, executor, state } = await held()
    twoOperators(r, [btc(), eth()], [btc(), eth()])
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
    expect(r.eth.world.sent).toHaveLength(1)
  })

  it('waits, with nothing sent, while the operators differ on the vault or the router, one does not answer, or fewer than two name it', async () => {
    const { r, executor, state } = await held()
    for (const [name, second] of [
      ['another vault', [btc(), eth({ address: OTHER_ETH })]],
      ['another router', [btc(), eth({ router: OTHER_ROUTER })]],
      ['another payout vault', [btc({ address: OTHER_BTC }), eth()]],
      ['no answer', 'down']
    ] as const) {
      twoOperators(r, [btc(), eth()], second)
      expect(await executor.advance(state, r.signal), name).toEqual(state)
    }
    namedByRig(r, [vault('BTC'), vault('ETH', { agreedBy: ['First'] })])
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.eth.world.sent).toHaveLength(0)
  })

  it('is not sent, and fails with its nonce given back, once both operators name another vault or router, or one reports a pause on either chain of the swap', async () => {
    const { r, executor, state } = await held()
    for (const [name, vaults] of [
      ['another vault', [btc(), eth({ address: OTHER_ETH })]],
      ['another router', [btc(), eth({ router: OTHER_ROUTER })]],
      ['a pause on the deposit chain', [btc(), eth({ chain_trading_paused: true })]],
      ['a pause on the payout chain', [btc({ halted: true }), eth()]],
      ['no vault for the deposit chain', [btc()]]
    ] as const) {
      twoOperators(r, vaults, vaults)
      expect(await executor.advance(state, r.signal), name).toMatchObject({ phase: 'failed', swap: state.swap })
    }
    expect(r.eth.world.sent).toHaveLength(0)
  })

  it('ends unsent once the quote has expired, even while the operators still differ', async () => {
    const { r, executor, state } = await held()
    twoOperators(r, [btc(), eth()], [btc(), eth({ address: OTHER_ETH })])
    r.clock.now += 11 * 60_000
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/expired/) })
    expect(r.eth.world.sent).toHaveLength(0)
  })

  it('is sent when the network already knows it, whatever the operators say now', async () => {
    const { r, executor, state } = await held()
    twoOperators(r, [btc(), eth()], [btc(), eth({ address: OTHER_ETH })])
    r.eth.world.known.add(state.txid)
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
  })

  it('waits when the network cannot be asked whether it knows the deposit', async () => {
    const { r, executor, state } = await held()
    r.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.eth.world.sent).toHaveLength(0)
  })

  it('sends no allowance either while the operators differ, and says when the allowance is already in the network\'s hands', async () => {
    const { r, executor, state } = await held(USDC)
    twoOperators(r, [btc(), eth()], [btc(), eth({ address: OTHER_ETH })])
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.eth.world.sent).toHaveLength(0)
    namedByRig(r, [vault('BTC'), vault('ETH', { address: OTHER_ETH })])
    r.eth.world.known.add(state.swap.approval?.txid ?? '')
    const gone = await executor.advance(state, r.signal)
    expect(gone.phase).toBe('failed')
    expect(gone.failure).toContain('its allowance was sent')
  })
})
