// A THORChain deposit is signed only on a vault two independent THORNode operators name. The executor is run over the real quorum client with two
// operators' answers canned, so what is proved is the whole path from the answers to the signature: nothing is built or signed on a
// disagreement, an operator that does not answer, a pause either reports, or a vault only one operator vouches for.
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { createThornodeQuorum } from '../../../../payments/clients/thornode-quorum.js'
import type { ThornodeFetch } from '../../../../payments/clients/thornode.js'
import { BTC_DESTINATION, BTC_VAULT, ETH_DESTINATION, ETH_VAULT, ROUTER, vault } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { LegError } from '../executor.js'
import type { ThorchainState } from '../thorchain-state.js'
import { thorRig } from './thorchain-rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const OTHER_BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const OTHER_ETH = '0x5555555555555555555555555555555555555555'
const OTHER_ROUTER = '0x6666666666666666666666666666666666666666'
const WEI = 10n ** 17n
const SATS = 50_000n
const FIRST = 'https://first.test'
const SECOND = 'https://second.test'

interface Wire { readonly chain: string, readonly address: string, readonly router?: string, readonly halted?: boolean, readonly chain_trading_paused?: boolean }

const btc = (over: Partial<Wire> = {}): Wire => ({ chain: 'BTC', address: BTC_VAULT, ...over })
const eth = (over: Partial<Wire> = {}): Wire => ({ chain: 'ETH', address: ETH_VAULT, router: ROUTER, ...over })

const listed = (vaults: readonly Wire[]): Response => new Response(JSON.stringify(vaults.map((entry) => ({
  halted: false, global_trading_paused: false, chain_trading_paused: false, chain_lp_actions_paused: false, gas_rate: '3', gas_rate_units: 'satsperbyte', outbound_fee: '1000', dust_threshold: '1000', ...entry
}))))

type Reply = readonly Wire[] | 'down'

/** The ports of a rig whose vaults are what two operators answer, and whose quote is the rig's own node. */
function twoOperators (r: ReturnType<typeof thorRig>, first: Reply, second: Reply): void {
  const fetch: ThornodeFetch = async (url) => {
    const reply = url.startsWith(FIRST) ? first : second
    if (reply === 'down') throw new Error('connection refused')
    return listed(reply)
  }
  const quorum = createThornodeQuorum({ fetch, operators: [{ operator: 'First', endpoint: FIRST }, { operator: 'Second', endpoint: SECOND }] })
  r.ports.thornode.inboundAddresses = async (signal) => await quorum.inboundAddresses(signal === undefined ? {} : { signal })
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

  it('is not sent once the operators differ on the vault, and waits while one does not answer', async () => {
    const { r, executor, state } = await held()
    twoOperators(r, [btc(), eth()], 'down')
    expect(await executor.advance(state, r.signal)).toEqual(state)
    twoOperators(r, [btc(), eth()], [btc({ address: OTHER_BTC }), eth()])
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('is not sent on a vault only one operator vouches for', async () => {
    const { r, executor, state } = await held()
    r.node.vaults = [vault('BTC', { agreedBy: ['First'] }), vault('ETH')]
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
    expect(r.btc.world.sent).toHaveLength(0)
  })
})
