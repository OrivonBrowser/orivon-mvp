import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import { createSubsystemContext, publishRoutes, publishStandards } from '../../registry.js'
import type { RouteService } from '../../route/route-service.js'
import type { BuiltinVerifier } from '../../standards/builtin-providers/environment.js'
import { installStandards } from '../../standards/install-standards.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { ProviderContext } from '../../standards/standard-router.js'
import { NETWORK_NODES, NETWORK_NODE_PROVIDERS, createNetworkNodes, networkNodeRows } from '../builtins.js'
import type { NodeEnvironment } from '../builtins.js'
import { ESPLORA_NODE_NAME, ESPLORA_PROVIDER_ID, createEsploraProvider } from '../esplora-node.js'

const FIRST = 'https://first.test/api'
const SECOND = 'https://second.test/api'
const SITE = 'https://bisq.eth'
const ADDRESS = 'bc1qesploraknownaddress000000000000000000'
const TXID = 'a'.repeat(64)
const NOW = 1_000_000
const registry = createStandardRegistry(OFFICIAL_MODULES)
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }

const text = (body: string, status = 200): { body: string, status: number } => ({ body, status })
const json = (value: unknown, status = 200): { body: string, status: number } => text(JSON.stringify(value), status)

function rig (answers: Record<string, { body: string, status: number } | Error>, overrides: Partial<Parameters<typeof createEsploraProvider>[0]> = {}) {
  const requests: Array<{ method: string, url: string }> = []
  const provider = createEsploraProvider({
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: SITE } : undefined,
    routedApp: () => false,
    siteTunnel: () => undefined,
    mayServeTunnelSite: () => true,
    endpoints: [FIRST, SECOND],
    fetch: async (url, init) => {
      requests.push({ method: init?.method ?? 'GET', url })
      const answer = answers[url]
      if (answer === undefined) return new Response('not found', { status: 404 })
      if (answer instanceof Error) throw answer
      return new Response(answer.body, { status: answer.status })
    },
    ...overrides
  })
  const call = async (fn: string, ...args: unknown[]): Promise<unknown> => await provider.call('BTC_NET_0_1', fn, args, ctx)
  return { provider, call, requests }
}

const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? String(error))
const declared = (fn: string, value: unknown): boolean => registry.checkResult('BTC_NET_0_1', fn, value).ok

describe('BTC_NET_0_1 over Esplora', () => {
  const status = { confirmed: true, block_height: 849_990 }
  const answers = {
    [`${FIRST}/address/${ADDRESS}/utxo`]: json([{ txid: TXID, vout: 0, value: 12_345, status }, { txid: 'c'.repeat(64), vout: 1, value: 777, status: { confirmed: false } }]),
    [`${FIRST}/blocks/tip/height`]: text('850000'),
    [`${FIRST}/fee-estimates`]: json({ 1: 80, 3: 40, 6: 20, 144: 2 }),
    [`${FIRST}/tx/${TXID}/hex`]: text('0200aa'),
    [`${FIRST}/tx/${TXID}/status`]: json(status),
    [`${FIRST}/address/${ADDRESS}/txs`]: json([
      { txid: 'c'.repeat(64), vin: [{ prevout: null }], vout: [{ scriptpubkey_address: ADDRESS, value: 777 }], status: { confirmed: false } },
      { txid: TXID, vin: [{ prevout: null }], vout: [{ scriptpubkey_address: ADDRESS, value: 12_345 }], status }
    ])
  }

  it('answers each read of the module in the shape the module declares', async () => {
    const { call } = rig(answers)
    const results: Array<[string, unknown]> = [
      ['getUTXOs', await call('getUTXOs', ADDRESS)],
      ['getBlockHeight', await call('getBlockHeight')],
      ['estimateFees', await call('estimateFees')],
      ['getAddressHistory', await call('getAddressHistory', ADDRESS)],
      ['addressActivity', await call('addressActivity', ADDRESS, 849_000)],
      ['getTransaction', await call('getTransaction', TXID)]
    ]
    for (const [fn, value] of results) expect(declared(fn, value), fn).toBe(true)
    expect(results.map(([, value]) => value)).toEqual([
      [{ txid: TXID, index: 0, sats: 12_345, height: 849_990 }, { txid: 'c'.repeat(64), index: 1, sats: 777, height: null }],
      850_000,
      { fastest: 80, fast: 40, normal: 20, economy: 2 },
      [{ txid: 'c'.repeat(64), height: null, sats: 777 }, { txid: TXID, height: 849_990, sats: 12_345 }],
      [{ txid: 'c'.repeat(64), height: null }, { txid: TXID, height: 849_990 }],
      { raw: new Uint8Array([2, 0, 0xaa]), height: 849_990, confirmations: 11 }
    ])
  })

  it('answers null for a transaction no server knows, and the shape of an unconfirmed one', async () => {
    const { call } = rig({ ...answers, [`${FIRST}/tx/${TXID}/status`]: json({ confirmed: false }) })
    expect(await call('getTransaction', 'b'.repeat(64))).toBeNull()
    expect(await call('getTransaction', TXID)).toEqual({ raw: new Uint8Array([2, 0, 0xaa]), height: null, confirmations: 0 })
  })

  it('answers what spends an output in the shape the module declares, with the spender\'s confirmations, and null for a transaction no server knows', async () => {
    const spender = 'd'.repeat(64)
    const { call } = rig({
      ...answers,
      [`${FIRST}/tx/${TXID}/outspend/0`]: json({ spent: false }),
      [`${FIRST}/tx/${TXID}/outspend/1`]: json({ spent: true, txid: spender, vin: 0, status: { confirmed: true, block_height: 849_995 } }),
      [`${FIRST}/tx/${TXID}/outspend/2`]: json({ spent: true, txid: spender, vin: 0, status: { confirmed: false } })
    })
    const unspent = await call('getOutspend', TXID, 0)
    const mined = await call('getOutspend', TXID, 1)
    const pooled = await call('getOutspend', TXID, 2)
    expect([unspent, mined, pooled, await call('getOutspend', 'b'.repeat(64), 0)]).toEqual([
      { spent: false, txid: null, height: null, confirmations: 0 },
      { spent: true, txid: spender, height: 849_995, confirmations: 6 },
      { spent: true, txid: spender, height: null, confirmations: 0 },
      null
    ])
    for (const value of [unspent, mined, pooled, null]) expect(declared('getOutspend', value)).toBe(true)
    expect(registry.checkCall('BTC_NET_0_1', 'getOutspend', [TXID, 0]).ok).toBe(true)
    expect(registry.checkCall('BTC_NET_0_1', 'getOutspend', [TXID, -1]).ok).toBe(false)
    expect(await code(call('getOutspend', TXID, -1))).toBe('invalid')
  })

  it('reads from blockstream.info when mempool.space cannot answer', async () => {
    const { call, requests } = rig({ [`${FIRST}/blocks/tip/height`]: new Error('offline'), [`${SECOND}/blocks/tip/height`]: text('850001') })
    expect(await call('getBlockHeight')).toBe(850_001)
    expect(requests.map((request) => request.url)).toEqual([`${FIRST}/blocks/tip/height`, `${SECOND}/blocks/tip/height`])
  })

  it('refuses what is not an address, an unknown function and a nonsense broadcast, and says unavailable when nothing answers', async () => {
    const { call, requests } = rig({})
    expect(await code(call('getUTXOs', 'not an address'))).toBe('invalid')
    expect(await code(call('broadcastTransaction', new Uint8Array(0)))).toBe('invalid')
    expect(await code(call('broadcastTransaction', 'zz'))).toBe('invalid')
    expect(await code(call('sendRaw', 'zz'))).toBe('unavailable')
    expect(requests).toEqual([])
    expect(await code(call('getBlockHeight'))).toBe('unavailable')
  })

  it('sends a broadcast once to mempool.space, and never to blockstream.info, whatever the first answers', async () => {
    const sent = rig({ [`${FIRST}/tx`]: text(TXID) })
    const raw = new Uint8Array([2, 0, 0, 0, 1, 0xff])
    expect(await sent.call('broadcastTransaction', raw)).toBe(TXID)
    expect(declared('broadcastTransaction', TXID)).toBe(true)
    expect(sent.requests).toEqual([{ method: 'POST', url: `${FIRST}/tx` }])
    for (const first of [new Error('reset'), text('busy', 503), text('bad-txns-inputs-missingorspent', 400)]) {
      const failed = rig({ [`${FIRST}/tx`]: first, [`${SECOND}/tx`]: text(TXID) })
      // Not 'unavailable': the router would hand the transaction to the next provider.
      expect(await code(failed.call('broadcastTransaction', raw))).toBe(first instanceof Error || first.status !== 400 ? 'timeout' : 'invalid')
      expect(failed.requests).toEqual([{ method: 'POST', url: `${FIRST}/tx` }])
    }
  })

  it('reports each call as answered or failed, and a refusal or a limit as neither', async () => {
    const outcomes: string[] = []
    const report = { answered: () => { outcomes.push('answered') }, failed: () => { outcomes.push('failed') } }
    const { call } = rig({ [`${FIRST}/blocks/tip/height`]: text('5'), [`${FIRST}/tx`]: text('busy', 503) }, { report })
    await call('getBlockHeight')
    await code(call('estimateFees'))
    await code(call('getUTXOs', 'not an address'))
    await code(call('broadcastTransaction', new Uint8Array([1])))
    expect(outcomes).toEqual(['answered', 'failed', 'failed'])
  })

  it('is over the limit, and not cut short, for an address with more history than the module carries', async () => {
    const page = Array.from({ length: 25 }, (_, n) => ({ txid: n.toString(16).padStart(64, '0'), vin: [{ prevout: null }], vout: [{ scriptpubkey_address: ADDRESS, value: 1 }], status: { confirmed: true, block_height: 100 - n } }))
    const { call } = rig({ [`${FIRST}/address/${ADDRESS}/txs`]: json(page) })
    // The second page does not exist on the fixture: the node is unavailable, not a history that stops at 25.
    expect(await code(call('getAddressHistory', ADDRESS))).toBe('unavailable')
  })

  it('answers no call the router did not hand it', async () => {
    const { provider } = rig(answers)
    const stranger: ProviderContext = { depth: 1, deadlineAt: NOW + 1000, signal: new AbortController().signal }
    expect(await code(provider.call('BTC_NET_0_1', 'getBlockHeight', [], stranger))).toBe('unavailable')
  })
})

describe('whom the Bitcoin node answers', () => {
  it('does not answer an app the person routed through a tunnel, and answers an app that is not', async () => {
    const routed = rig({ [`${FIRST}/blocks/tip/height`]: text('1') }, { routedApp: () => true })
    expect(await code(routed.call('getBlockHeight'))).toBe('unavailable')
    expect(routed.requests).toEqual([])
    const direct = rig({ [`${FIRST}/blocks/tip/height`]: text('1') }, { routedApp: () => false })
    expect(await direct.call('getBlockHeight')).toBe(1)
  })

  it('looks at the site or app an integration calls for too, not only at the integration', async () => {
    const root = 'https://root.example'
    const nested = (overrides: Partial<Parameters<typeof createEsploraProvider>[0]>) => rig({ [`${FIRST}/blocks/tip/height`]: text('3') }, { partiesOf: (context) => context === ctx ? { caller: 'https://integration.example', onBehalfOf: root } : undefined, ...overrides })
    const tunnelled = nested({ siteTunnel: (origin) => origin === root ? 'nym' : undefined, mayServeTunnelSite: () => false })
    expect(await code(tunnelled.call('getBlockHeight'))).toBe('unavailable')
    expect(tunnelled.requests).toEqual([])
    const routed = nested({ routedApp: (origin) => origin === root })
    expect(await code(routed.call('getBlockHeight'))).toBe('unavailable')
    expect(routed.requests).toEqual([])
    expect(await nested({}).call('getBlockHeight')).toBe(3)
  })

  it('answers a website on a tunnel of its own only while the nodes may serve that tunnel, as the verifier does', async () => {
    const asked: string[] = []
    const own = (mayServe: boolean) => rig({ [`${FIRST}/blocks/tip/height`]: text('7') }, { siteTunnel: () => 'nym', mayServeTunnelSite: (tunnel) => { asked.push(tunnel); return mayServe } })
    const refused = own(false)
    expect(await code(refused.call('getBlockHeight'))).toBe('unavailable')
    expect(refused.requests).toEqual([])
    expect(await own(true).call('getBlockHeight')).toBe(7)
    expect(asked).toEqual(['nym', 'nym'])
  })
})

describe('the Bitcoin node as a built-in', () => {
  const env = (overrides: Partial<NodeEnvironment> = {}): NodeEnvironment => ({
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: SITE } : undefined,
    routedApp: () => false,
    siteTunnel: () => undefined,
    mayServeTunnelSite: () => true,
    esplora: [FIRST],
    fetchFor: (name) => async (url) => { requested.push(`${name} ${url}`); return new Response('9') },
    callInternal: async () => { throw new Error('the Bitcoin node reads no Ethereum') },
    ...overrides
  })
  const requested: string[] = []

  it('is one row of the Network nodes list, keyed BTC_NET_0_1, named for the server it asks', () => {
    expect(NETWORK_NODE_PROVIDERS['builtin:esplora']).toBe(ESPLORA_PROVIDER_ID)
    expect(networkNodeRows().filter((row) => row.id === 'builtin:esplora')).toEqual([{ builtIn: true, id: 'builtin:esplora', type: 'network-node', key: 'BTC_NET_0_1', name: 'mempool.space (Bitcoin)', provides: ['BTC_NET_0_1'], installedAt: 0 }])
    expect(NETWORK_NODES.map((node) => node.providerId)).toContain(ESPLORA_PROVIDER_ID)
  })

  it('asks for its fetch under its own name, so its route sign-in is its own', async () => {
    const [made] = createNetworkNodes(env())
    expect(made?.provider.id).toBe(ESPLORA_PROVIDER_ID)
    expect(made?.rating).toEqual({ level: 1 })
    expect(await made?.provider.call('BTC_NET_0_1', 'getBlockHeight', [], ctx)).toBe(9)
    expect(requested).toEqual([`${ESPLORA_NODE_NAME} ${FIRST}/blocks/tip/height`])
  })

  it('is installed with the standards: it answers a site through BTC_NET_0_1_READONLY, wears Integration L1 by Orivon, and is not there without a fetch', async () => {
    const setup = (nodes?: Parameters<typeof installStandards>[1]['nodes']) => {
      const subsystem = createSubsystemContext({} as unknown as App)
      const standards = createStandardsService()
      publishStandards(subsystem, standards)
      publishRoutes(subsystem, { hub: { isApp: () => false, isRouted: () => false, profileFor: () => 'direct' } } as unknown as RouteService)
      installStandards(subsystem, { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: { integrationFor: async () => await Promise.resolve(mixedVerdict([], true)), integrationKnown: () => undefined }, verifier: {} as BuiltinVerifier, ...(nodes === undefined ? {} : { nodes }) })
      return standards
    }
    const without = setup()
    expect(without.providers.providersFor('BTC_NET_0_1')).toHaveLength(0)
    const asked = vi.fn(async () => new Response('850000'))
    const standards = setup({ fetchFor: () => asked, mayServeTunnelSite: () => true, esplora: [FIRST] })
    expect(standards.providers.providersFor('BTC_NET_0_1').map((provider) => provider.id)).toEqual([ESPLORA_PROVIDER_ID])
    expect(standards.connectionLevels.levelOf(ESPLORA_PROVIDER_ID)).toEqual({ level: 1, by: 'Orivon' })
    expect(await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'BTC_NET_0_1_READONLY', fn: 'getBlockHeight', args: [] }, new AbortController().signal)).toBe(850_000)
    expect(asked).toHaveBeenCalledWith(`${FIRST}/blocks/tip/height`, expect.anything())
  })

  it('never gives a transaction to a second BTC_NET_0_1 provider when the built-in failed to send it', async () => {
    const subsystem = createSubsystemContext({} as unknown as App)
    const standards = createStandardsService()
    publishStandards(subsystem, standards)
    publishRoutes(subsystem, { hub: { isApp: () => false, isRouted: () => false, profileFor: () => 'direct' } } as unknown as RouteService)
    const fetched = vi.fn(async () => { throw new Error('reset') })
    installStandards(subsystem, { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: { integrationFor: async () => await Promise.resolve(mixedVerdict([], true)), integrationKnown: () => undefined }, verifier: {} as BuiltinVerifier, nodes: { fetchFor: () => fetched, mayServeTunnelSite: () => true, esplora: [FIRST] } })
    const second = vi.fn(async () => TXID)
    standards.providers.add({ id: 'second', name: 'second', where: 'elsewhere', codes: ['BTC_NET_0_1'], call: second })
    expect(standards.providers.providersFor('BTC_NET_0_1').map((provider) => provider.id)).toEqual([ESPLORA_PROVIDER_ID, 'second'])
    await expect(standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'BTC_NET_0_1', fn: 'broadcastTransaction', args: [new Uint8Array([2, 0, 1])] }, new AbortController().signal)).rejects.toMatchObject({ code: 'timeout' })
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
  })
})
