import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import { BTC_USD_FEED, ETH_USD_FEED } from '../../../wallet/eth/chainlink.js'
import { createSubsystemContext, publishRoutes, publishStandards } from '../../registry.js'
import type { RouteService } from '../../route/route-service.js'
import type { BuiltinVerifier } from '../../standards/builtin-providers/environment.js'
import { ETH_NET_PROVIDER_ID } from '../../standards/builtin-providers/eth-net.js'
import { installStandards } from '../../standards/install-standards.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { ProviderContext, StandardRouter } from '../../standards/standard-router.js'
import { NETWORK_NODE_PROVIDERS, PRICE_NODE_ID, networkNodeRows } from '../builtins.js'
import { PRICE_PROVIDER_ID, createPriceProvider } from '../price-node.js'
import type { PriceNodeDeps } from '../price-node.js'

const SITE = 'https://bisq.eth'
const OTHER = 'integration:https://shop.example#cart'
const NOW_MS = 1_793_353_600_000
const NOW_S = NOW_MS / 1000
const registry = createStandardRegistry(OFFICIAL_MODULES)
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW_MS + 15_000, signal: new AbortController().signal }

const word = (value: bigint): string => value.toString(16).padStart(64, '0')
const round = (answer: bigint, updatedAt = BigInt(NOW_S - 20), roundId = 7n): Uint8Array =>
  Uint8Array.from(Buffer.from([roundId, answer, updatedAt, updatedAt, roundId].map(word).join(''), 'hex'))
const data = (bytes: Uint8Array): { data: Uint8Array, revert: null, offchainLookup: null } => ({ data: bytes, revert: null, offchainLookup: null })

type Call = Parameters<StandardRouter['callInternal']>
function rig (answer: (...call: Call) => Promise<unknown> = async () => data(round(222_591_664_788n)), overrides: Partial<PriceNodeDeps> = {}) {
  const made: Call[] = []
  const reports: string[] = []
  const callInternal = vi.fn(async (...call: Call) => { made.push(call); return await answer(...call) })
  const provider = createPriceProvider({
    now: () => NOW_MS,
    partiesOf: (context) => context === ctx ? { caller: SITE } : undefined,
    routedApp: () => false,
    callInternal,
    report: { answered: () => { reports.push('answered') }, failed: () => { reports.push('failed') } },
    ...overrides
  })
  const call = async (code: string, fn: string, ...args: unknown[]): Promise<unknown> => await provider.call(code, fn, args, ctx)
  return { provider, call, made, reports }
}
const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? String(error))

describe('ETH_PRICE_0_1 and BTC_PRICE_0_1 from Chainlink', () => {
  it('answers the price in dollars in the shape the module declares, from the feed of each coin, as one source', async () => {
    const eth = await rig().call('ETH_PRICE_0_1', 'price', 'USD')
    expect(eth).toEqual({ price: '2225.91664788', at: (NOW_S - 20) * 1000, sources: 1 })
    expect(registry.checkResult('ETH_PRICE_0_1', 'price', eth).ok).toBe(true)
    const btc = await rig(async () => data(round(7_700_050_000_000n))).call('BTC_PRICE_0_1', 'price', 'USD')
    expect(btc).toMatchObject({ price: '77000.5', sources: 1 })
    expect(registry.checkResult('BTC_PRICE_0_1', 'price', btc).ok).toBe(true)
  })

  it('reads the feed with one call of ETH_NET_0_1_READONLY as the browser, carrying the party it serves, and follows no offchain lookup', async () => {
    const { call, made } = rig()
    await call('ETH_PRICE_0_1', 'price', 'USD')
    await call('BTC_PRICE_0_1', 'price', 'USD')
    expect(made).toHaveLength(2)
    const [principal, readCode, fn, args, options] = made[0] as Call
    expect([principal, readCode, fn]).toEqual(['internal:browser', 'ETH_NET_0_1_READONLY', 'call'])
    expect(args).toEqual([{ to: ETH_USD_FEED.proxy, data: Uint8Array.from([0xfe, 0xaf, 0x96, 0x8c]) }, 'latest', { ccipRead: false }])
    expect(made[1]?.[3]).toEqual([{ to: BTC_USD_FEED.proxy, data: Uint8Array.from([0xfe, 0xaf, 0x96, 0x8c]) }, 'latest', { ccipRead: false }])
    expect(options).toEqual({ parent: { caller: SITE, onBehalfOf: SITE, depth: 1, deadlineAt: ctx.deadlineAt }, signal: ctx.signal })
  })

  it('keeps the root of a chain it is called inside: the site an integration serves, not the integration', async () => {
    const { call, made } = rig(undefined, { partiesOf: (context) => context === ctx ? { caller: OTHER, onBehalfOf: SITE } : undefined })
    await call('ETH_PRICE_0_1', 'price', 'USD')
    expect(made[0]?.[4]?.parent).toEqual({ caller: OTHER, onBehalfOf: SITE, depth: 1, deadlineAt: ctx.deadlineAt })
  })

  it('answers dollars only: another currency is left to a provider that has one, and nothing is read for it', async () => {
    const { call, made, reports } = rig()
    expect(await code(call('ETH_PRICE_0_1', 'price', 'EUR'))).toBe('unavailable')
    expect(await code(call('BTC_PRICE_0_1', 'price', 'JPY'))).toBe('unavailable')
    expect(made).toEqual([])
    expect(reports).toEqual([])
  })

  it('answers no other function and no other code', async () => {
    const { call, made } = rig()
    expect(await code(call('ETH_PRICE_0_1', 'history', 'USD'))).toBe('unavailable')
    expect(await code(call('SOL_PRICE_0_1', 'price', 'USD'))).toBe('unavailable')
    expect(await code(call('constructor', 'price', 'USD'))).toBe('unavailable')
    expect(made).toEqual([])
  })

  it('answers no call the router did not hand it', async () => {
    const { provider, made } = rig()
    const stranger: ProviderContext = { depth: 1, deadlineAt: NOW_MS + 1000, signal: new AbortController().signal }
    expect(await code(provider.call('ETH_PRICE_0_1', 'price', ['USD'], stranger))).toBe('unavailable')
    expect(made).toEqual([])
  })

  it('says unavailable for a price it cannot trust: no data, a revert, an old update, a failed feed, an answer of the wrong size', async () => {
    const answers: unknown[] = [
      { data: null, revert: new Uint8Array([1]), offchainLookup: null },
      { data: null, revert: null, offchainLookup: new Uint8Array([1]) },
      data(new Uint8Array()),
      data(round(222_591_664_788n, BigInt(NOW_S - 3 * 3600))),
      data(round(0n)),
      data(round(-5n + (1n << 256n))),
      data(round(222_591_664_788n).subarray(0, 128)),
      null
    ]
    for (const answer of answers) expect(await code(rig(async () => answer).call('ETH_PRICE_0_1', 'price', 'USD'))).toBe('unavailable')
  })

  it('forwards a deadline and a limit of the Ethereum read as they are, and any other refusal as unavailable', async () => {
    const failing = (reason: 'timeout' | 'limit' | 'denied' | 'invalid' | 'unavailable' | 'closed') => rig(async () => { throw fail(reason, 'words') })
    expect(await code(failing('timeout').call('ETH_PRICE_0_1', 'price', 'USD'))).toBe('timeout')
    expect(await code(failing('limit').call('ETH_PRICE_0_1', 'price', 'USD'))).toBe('limit')
    for (const reason of ['denied', 'invalid', 'unavailable', 'closed'] as const) expect(await code(failing(reason).call('ETH_PRICE_0_1', 'price', 'USD'))).toBe('unavailable')
    expect(await code(rig(async () => { throw new Error('boom') }).call('ETH_PRICE_0_1', 'price', 'USD'))).toBe('unavailable')
  })

  it('reports each call as answered or failed for the row\'s health, and a limit, another currency and an abandoned call as neither', async () => {
    const good = rig()
    await good.call('ETH_PRICE_0_1', 'price', 'USD')
    expect(good.reports).toEqual(['answered'])
    const dead = rig(async () => { throw fail('unavailable', 'words') })
    await dead.call('ETH_PRICE_0_1', 'price', 'USD').catch(() => {})
    expect(dead.reports).toEqual(['failed'])
    const stale = rig(async () => data(round(1n, 1n)))
    await stale.call('BTC_PRICE_0_1', 'price', 'USD').catch(() => {})
    expect(stale.reports).toEqual(['failed'])
    const limited = rig(async () => { throw fail('limit', 'words') })
    await limited.call('ETH_PRICE_0_1', 'price', 'USD').catch(() => {})
    expect(limited.reports).toEqual([])
    const controller = new AbortController()
    const abandoned: ProviderContext = { depth: 1, deadlineAt: NOW_MS + 15_000, signal: controller.signal }
    const gone = rig(async () => { controller.abort(); throw fail('closed', 'words') }, { partiesOf: (context) => context === abandoned ? { caller: SITE } : undefined })
    await expect(gone.provider.call('ETH_PRICE_0_1', 'price', ['USD'], abandoned)).rejects.toMatchObject({ code: 'closed' })
    expect(gone.reports).toEqual([])
  })
})

describe('whom the price node answers', () => {
  it('does not answer an app the person routed through a tunnel, and answers an app that is not', async () => {
    const routed = rig(undefined, { routedApp: (origin) => origin === SITE })
    expect(await code(routed.call('ETH_PRICE_0_1', 'price', 'USD'))).toBe('unavailable')
    expect(routed.made).toEqual([])
    expect(await rig(undefined, { routedApp: () => false }).call('ETH_PRICE_0_1', 'price', 'USD')).toMatchObject({ sources: 1 })
  })

  it('looks at the site or app an integration calls for too, not only at the integration', async () => {
    const asked = rig(undefined, { partiesOf: (context) => context === ctx ? { caller: OTHER, onBehalfOf: SITE } : undefined, routedApp: (origin) => origin === SITE })
    expect(await code(asked.call('ETH_PRICE_0_1', 'price', 'USD'))).toBe('unavailable')
    expect(asked.made).toEqual([])
  })

  it('has the id its row and its connection level are read under', () => {
    expect(rig().provider).toMatchObject({ id: PRICE_PROVIDER_ID, name: 'Chainlink prices', where: 'through your Ethereum node', codes: ['ETH_PRICE_0_1', 'BTC_PRICE_0_1'] })
  })
})

describe('the price node as a built-in', () => {
  const hex = (bytes: Uint8Array): string => `0x${Buffer.from(bytes).toString('hex')}`

  /** The standards with the browser's own Ethereum provider over a host that answers the one feed read, recording how it was asked; the installed node reads the real clock, so the round it answers by default is twenty seconds old now. */
  function installed (answer: (method: string, params: readonly unknown[]) => unknown = () => hex(round(222_591_664_788n, BigInt(Math.floor(Date.now() / 1000) - 20))), profileOf: (origin: string) => string = () => 'direct', sender?: number) {
    const subsystem = createSubsystemContext({} as unknown as App)
    const standards = createStandardsService()
    publishStandards(subsystem, standards)
    publishRoutes(subsystem, { hub: { isApp: () => false, isRouted: () => false, profileFor: profileOf } } as unknown as RouteService)
    const asked: Array<{ origin: string, method: string, params: readonly unknown[], ccipRead: boolean | undefined, sender: number | undefined, tracked: Array<{ caller: string, onBehalfOf: string | undefined, code: string }> }> = []
    const verifier = {
      verifierEthRpc: async (origin: string, method: string, params: readonly unknown[], _deadlineMs: number, ccipRead?: boolean, _signal?: AbortSignal, _unused?: undefined, sender?: number) => {
        asked.push({ origin, method, params, ccipRead, sender, tracked: standards.tracker.list().map((call) => ({ caller: call.caller, onBehalfOf: call.onBehalfOf, code: call.code })) })
        return { ok: true as const, result: answer(method, params), answeredBy: { provider: 'helios' as const, proven: true } }
      }
    } as unknown as BuiltinVerifier
    installStandards(subsystem, { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: { integrationFor: async () => await Promise.resolve(mixedVerdict([], true)), integrationKnown: () => undefined }, verifier, nodes: { fetchFor: () => async () => new Response(''), mayServeTunnelSite: () => true, esplora: ['https://explorer.test'] } })
    const ask = async (codeName: string, ...args: unknown[]): Promise<unknown> => await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 15_000, undefined, sender), code: codeName, fn: 'price', args }, new AbortController().signal)
    return { standards, asked, ask }
  }

  it('is one row of the Network nodes list, keyed ETH_PRICE_0_1, that answers both prices and uses the Ethereum node\'s reads, with no hand-written note beside the code it uses', () => {
    expect(NETWORK_NODE_PROVIDERS[PRICE_NODE_ID]).toBe(PRICE_PROVIDER_ID)
    expect(networkNodeRows().filter((row) => row.id === PRICE_NODE_ID)).toEqual([
      { builtIn: true, id: PRICE_NODE_ID, type: 'network-node', key: 'ETH_PRICE_0_1', name: 'Chainlink prices', provides: ['ETH_PRICE_0_1', 'BTC_PRICE_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }], installedAt: 0 }
    ])
  })

  it('is installed with the standards: a site reads both prices, each by one eth_call of its feed asked as the browser for the site, with no offchain lookup', async () => {
    const { ask, asked } = installed()
    expect(await ask('ETH_PRICE_0_1', 'USD')).toMatchObject({ price: '2225.91664788', sources: 1 })
    expect(await ask('BTC_PRICE_0_1', 'USD')).toMatchObject({ price: '2225.91664788', sources: 1 })
    expect(asked.map((read) => [read.origin, read.method, read.ccipRead])).toEqual([[SITE, 'eth_call', false], [SITE, 'eth_call', false]])
    expect(asked.map((read) => read.params)).toEqual([
      [{ to: ETH_USD_FEED.proxy, data: '0xfeaf968c' }, 'latest'],
      [{ to: BTC_USD_FEED.proxy, data: '0xfeaf968c' }, 'latest']
    ])
    // While the nested read was made, the shell's list of waiting calls named the browser as the caller and the site as whom it served.
    expect(asked[0]?.tracked).toEqual(expect.arrayContaining([
      { caller: SITE, onBehalfOf: undefined, code: 'ETH_PRICE_0_1' },
      { caller: 'internal:browser', onBehalfOf: SITE, code: 'ETH_NET_0_1_READONLY' }
    ]))
  })

  it('reads a site on a tunnel of its own as that site, so the host follows the site\'s tunnel and not the direct route', async () => {
    const { ask, asked } = installed(undefined, (origin) => origin === SITE ? 'nym' : 'direct')
    expect(await ask('ETH_PRICE_0_1', 'USD')).toMatchObject({ sources: 1 })
    expect(asked.map((read) => read.origin)).toEqual([SITE])
  })

  it('reads for the tab that asked, so a tab on a tunnel of its own keeps its price read on that tunnel', async () => {
    const { ask, asked } = installed(undefined, undefined, 41)
    expect(await ask('ETH_PRICE_0_1', 'USD')).toMatchObject({ sources: 1 })
    expect(asked.map((read) => read.sender)).toEqual([41])
  })

  it('wears the connection level of the Ethereum node that answers the read, since no one rates it on its own', () => {
    const { standards } = installed()
    expect(standards.providers.providersFor('ETH_NET_0_1', 'internal:browser')[0]?.id).toBe(ETH_NET_PROVIDER_ID)
    expect(standards.connectionLevels.levelOf(ETH_NET_PROVIDER_ID)).toEqual({ level: 2, by: 'Orivon' })
    expect(standards.connectionLevels.levelOf(PRICE_PROVIDER_ID)).toEqual({ level: 2, by: 'Orivon' })
  })

  it('is unavailable when the Ethereum node gives no feed answer, so a page that asks learns nothing and reads null', async () => {
    const { ask } = installed(() => '0x')
    await expect(ask('ETH_PRICE_0_1', 'USD')).rejects.toMatchObject({ code: 'unavailable' })
    await expect(ask('ETH_PRICE_0_1', 'EUR')).rejects.toMatchObject({ code: 'unavailable' })
  })
})
