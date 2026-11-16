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
import { BOLTZ_NODE_ID, NETWORK_NODES, NETWORK_NODE_PROVIDERS, createNetworkNodes, isNetworkNodeRow, networkNodeRows } from '../builtins.js'
import type { NodeEnvironment } from '../builtins.js'
import { BOLTZ_NODE_NAME, BOLTZ_PROVIDER_ID, createBoltzProvider } from '../boltz-node.js'

const ENDPOINT = 'https://boltz.test'
const SITE = 'https://shop.example'
const NOW = 1_800_000_000_000
const KEY = `02${'11'.repeat(32)}`
const REFUND = `03${'22'.repeat(32)}`
const PAIR_HASH = 'ab'.repeat(32)
const INVOICE = `lnbc1${'q'.repeat(60)}`
const ADDRESS = `bc1p${'q'.repeat(58)}`
const registry = createStandardRegistry(OFFICIAL_MODULES)
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }

const PAIRS = { BTC: { BTC: { hash: PAIR_HASH, rate: 1, limits: { maximal: 25_000_000, minimal: 1_000, maximalZeroConf: 0 }, fees: { percentage: 0.1, minerFees: 462 } } } }
const SWAP = {
  id: 'Ab12Cd34Ef',
  bip21: `bitcoin:${ADDRESS}?amount=0.00102&label=Send%20to%20BTC%20lightning`,
  address: ADDRESS,
  swapTree: { claimLeaf: { version: 192, output: 'a914' + '00'.repeat(20) + '88' }, refundLeaf: { version: 192, output: '20' + '00'.repeat(32) + 'ad' } },
  claimPublicKey: KEY,
  timeoutBlockHeight: 880_000,
  expectedAmount: 102_000
}
const REQUEST = { invoice: INVOICE, refundPublicKey: REFUND, pairHash: PAIR_HASH }

const json = (value: unknown, status = 200): { body: string, status: number } => ({ body: JSON.stringify(value), status })

type Answers = (url: string, init: RequestInit | undefined) => { body: string, status: number } | Error | undefined

function rig (answers: Answers, overrides: Partial<Parameters<typeof createBoltzProvider>[0]> = {}) {
  const requests: string[] = []
  const inits: Array<RequestInit | undefined> = []
  const report = { answered: vi.fn(), failed: vi.fn() }
  const provider = createBoltzProvider({
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: 'internal:payments', onBehalfOf: SITE } : undefined,
    routedApp: () => false,
    siteTunnel: () => undefined,
    mayServeTunnelSite: () => true,
    endpoint: ENDPOINT,
    report,
    fetch: async (url, init) => {
      requests.push(url)
      inits.push(init)
      const answer = answers(url, init)
      if (answer === undefined) return new Response('not found', { status: 404 })
      if (answer instanceof Error) throw answer
      return new Response(answer.body, { status: answer.status })
    },
    ...overrides
  })
  const call = async (fn: string, ...args: unknown[]): Promise<unknown> => await provider.call('BOLTZ_NET_0_1', fn, args, ctx)
  return { provider, call, requests, inits, report }
}

const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? String(error))
const declared = (fn: string, value: unknown): boolean => registry.checkResult('BOLTZ_NET_0_1', fn, value).ok
const ok: Answers = (url, init) => url.endsWith('/v2/swap/submarine') ? (init?.method === 'POST' ? json(SWAP) : json(PAIRS)) : url.includes('/v2/swap/') ? json({ status: 'swap.created' }) : undefined

describe('BOLTZ_NET_0_1 over Boltz', () => {
  it('answers each function of the module in the shape the module declares', async () => {
    const { call } = rig(ok)
    const pairs = await call('pairs')
    const swap = await call('createSubmarine', REQUEST)
    const status = await call('swapStatus', 'Ab12Cd34Ef')
    expect(declared('pairs', pairs)).toBe(true)
    expect(declared('createSubmarine', swap)).toBe(true)
    expect(declared('swapStatus', status)).toBe(true)
    expect(pairs).toEqual({ hash: PAIR_HASH, minimalSats: 1_000, maximalSats: 25_000_000, feeMilliPercent: 100, minerFeeSats: 462 })
    expect(swap).toEqual({ id: 'Ab12Cd34Ef', bip21: SWAP.bip21, address: ADDRESS, swapTree: SWAP.swapTree, claimPublicKey: KEY, timeoutBlockHeight: 880_000, expectedAmount: 102_000 })
    expect(status).toEqual({ status: 'swap.created' })
  })

  it('answers null for a swap the service does not know', async () => {
    const { call } = rig(() => json({ error: 'could not find swap' }, 404))
    expect(await call('swapStatus', 'Ab12Cd34Ef')).toBeNull()
  })

  it('asks for the pairs with a GET that carries nothing, and for a swap with a POST of the invoice, the key and the hash alone', async () => {
    const { call, requests, inits } = rig(ok)
    await call('pairs')
    await call('createSubmarine', { ...REQUEST, extra: 'dropped' })
    expect(requests).toEqual([`${ENDPOINT}/v2/swap/submarine`, `${ENDPOINT}/v2/swap/submarine`])
    expect(inits.map((init) => init?.method)).toEqual(['GET', 'POST'])
    expect(inits[0]?.body).toBeUndefined()
    expect(JSON.parse(String(inits[1]?.body))).toEqual({ from: 'BTC', to: 'BTC', invoice: INVOICE, refundPublicKey: REFUND, pairHash: PAIR_HASH })
  })

  it('refuses what is not a well formed request as invalid before it asks, and says why in no words of the service', async () => {
    const { call, requests, report } = rig(ok)
    expect(await code(call('createSubmarine', null))).toBe('invalid')
    expect(await code(call('createSubmarine', {}))).toBe('invalid')
    expect(await code(call('createSubmarine', { ...REQUEST, invoice: 5 }))).toBe('invalid')
    expect(await code(call('createSubmarine', { ...REQUEST, invoice: 'not an invoice' }))).toBe('invalid')
    expect(await code(call('createSubmarine', { ...REQUEST, refundPublicKey: KEY.slice(2) }))).toBe('invalid')
    expect(await code(call('createSubmarine', { ...REQUEST, pairHash: 'ab' }))).toBe('invalid')
    expect(await code(call('swapStatus', '../x'))).toBe('invalid')
    expect(requests).toEqual([])
    expect(report.failed).not.toHaveBeenCalled()
    expect(await code(call('nothing'))).toBe('unavailable')
  })

  it('answers invalid when the service refuses the swap, which is not a failure of the service', async () => {
    const { call, report } = rig(() => json({ error: 'pair hash mismatch' }, 400))
    expect(await code(call('createSubmarine', REQUEST))).toBe('invalid')
    expect(report.failed).not.toHaveBeenCalled()
  })

  it('answers a failed creation of a swap as a timeout, since the service may have made it: no other provider is tried', async () => {
    for (const answer of [{ body: 'busy', status: 503 }, new Error('reset'), json({ id: 5 })]) {
      const { call, report } = rig(() => answer)
      expect(await code(call('createSubmarine', REQUEST))).toBe('timeout')
      expect(report.failed).toHaveBeenCalledTimes(1)
    }
  })

  it('answers unavailable when the service cannot answer a read or answers what is not an answer, and tells the row it failed', async () => {
    const down = rig(() => ({ body: 'busy', status: 503 }))
    expect(await code(down.call('pairs'))).toBe('unavailable')
    const reset = rig(() => new Error('reset'))
    expect(await code(reset.call('pairs'))).toBe('unavailable')
    const odd = rig(() => json({ BTC: { BTC: { hash: 5 } } }))
    expect(await code(odd.call('pairs'))).toBe('unavailable')
    const status = rig(() => ({ body: 'busy', status: 500 }))
    expect(await code(status.call('swapStatus', 'Ab12Cd34Ef'))).toBe('unavailable')
    for (const { report } of [down, reset, odd, status]) expect(report.failed).toHaveBeenCalledTimes(1)
    const fine = rig(ok)
    await fine.call('pairs')
    expect(fine.report.answered).toHaveBeenCalledTimes(1)
  })

  it('follows no redirect', async () => {
    const redirect = rig(() => ({ body: '', status: 302 }))
    expect(await code(redirect.call('pairs'))).toBe('unavailable')
    expect(redirect.requests).toEqual([`${ENDPOINT}/v2/swap/submarine`])
    expect(redirect.inits.map((init) => init?.redirect)).toEqual(['manual'])
  })

  it('refuses a redirect the fetch reports as an opaque one, and the failure counts against the node', async () => {
    const opaque = rig(ok, { fetch: async () => ({ status: 0, type: 'opaqueredirect', ok: false, body: null }) as unknown as Response })
    expect(await code(opaque.call('pairs'))).toBe('unavailable')
    expect(opaque.report.failed).toHaveBeenCalledTimes(1)
  })

  it('asks only its own origin', async () => {
    const stray = rig(ok, { endpoint: 'https://boltz.test' })
    await stray.call('pairs')
    expect(stray.requests.every((url) => url.startsWith('https://boltz.test/'))).toBe(true)
  })
})

describe('whom the Boltz node answers', () => {
  it('does not answer a payment made for an app the person routed through a tunnel', async () => {
    const routed = rig(ok, { routedApp: (origin) => origin === SITE })
    expect(await code(routed.call('pairs'))).toBe('unavailable')
    expect(routed.requests).toEqual([])
    const direct = rig(ok, { routedApp: () => false })
    expect(await code(direct.call('pairs'))).toBe('resolved')
  })

  it('does not create a swap for an app the person routed through a tunnel either', async () => {
    const routed = rig(ok, { routedApp: (origin) => origin === SITE })
    expect(await code(routed.call('createSubmarine', REQUEST))).toBe('unavailable')
    expect(routed.requests).toEqual([])
  })

  it('answers a payment made for a website on a tunnel of its own only while the nodes may serve that tunnel', async () => {
    const asked: string[] = []
    const own = (mayServe: boolean) => rig(ok, { siteTunnel: (origin) => origin === SITE ? 'nym' : undefined, mayServeTunnelSite: (tunnel) => { asked.push(tunnel); return mayServe } })
    const refused = own(false)
    expect(await code(refused.call('pairs'))).toBe('unavailable')
    expect(refused.requests).toEqual([])
    expect(await code(own(true).call('pairs'))).toBe('resolved')
    expect(asked).toEqual(['nym', 'nym'])
  })

  it('does not look at the browser\'s own payments for an origin, and answers when nobody is served', async () => {
    const alone = rig(ok, { partiesOf: (context) => context === ctx ? { caller: 'internal:payments' } : undefined, routedApp: () => true, siteTunnel: () => 'nym', mayServeTunnelSite: () => false })
    expect(await code(alone.call('pairs'))).toBe('resolved')
  })

  it('is unavailable for a context the router did not hand out', async () => {
    const { provider } = rig(ok)
    expect(await code(provider.call('BOLTZ_NET_0_1', 'pairs', [], { ...ctx, depth: 2 }))).toBe('unavailable')
  })
})

describe('the Boltz node as a built-in', () => {
  const requested: string[] = []
  const env = (overrides: Partial<NodeEnvironment> = {}): NodeEnvironment => ({
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: 'internal:payments' } : undefined,
    routedApp: () => false,
    siteTunnel: () => undefined,
    mayServeTunnelSite: () => true,
    esplora: ['https://esplora.test/api'],
    boltz: ENDPOINT,
    callInternal: async () => { throw new Error('the Boltz node makes no nested call') },
    fetchFor: (name) => async (url) => { requested.push(`${name} ${url}`); return new Response(JSON.stringify(PAIRS)) },
    ...overrides
  })

  it('is a row of the Network nodes list beside the others, keyed BOLTZ_NET_0_1', () => {
    expect(NETWORK_NODES.map((node) => node.row.id)).toContain(BOLTZ_NODE_ID)
    expect(NETWORK_NODE_PROVIDERS).toMatchObject({ [BOLTZ_NODE_ID]: BOLTZ_PROVIDER_ID })
    expect(networkNodeRows()).toContainEqual({ builtIn: true, id: 'builtin:boltz', type: 'network-node', key: 'BOLTZ_NET_0_1', name: 'Boltz (api.boltz.exchange)', provides: ['BOLTZ_NET_0_1'], installedAt: 0 })
    expect(isNetworkNodeRow(BOLTZ_NODE_ID)).toBe(true)
  })

  it('asks for its fetch under its own name, so its route sign-in is its own, and wears Integration L1', async () => {
    const made = createNetworkNodes(env()).find((node) => node.rowId === BOLTZ_NODE_ID)
    expect(made?.provider.id).toBe(BOLTZ_PROVIDER_ID)
    expect(made?.rating).toEqual({ level: 1 })
    expect(await made?.provider.call('BOLTZ_NET_0_1', 'pairs', [], ctx)).toMatchObject({ hash: PAIR_HASH })
    expect(requested).toEqual([`${BOLTZ_NODE_NAME} ${ENDPOINT}/v2/swap/submarine`])
    expect(BOLTZ_NODE_NAME).toBe('boltz')
  })

  it('asks the public Boltz API when no origin is named', async () => {
    requested.length = 0
    const { boltz: _named, ...unnamed } = env()
    const made = createNetworkNodes(unnamed).find((node) => node.rowId === BOLTZ_NODE_ID)
    await made?.provider.call('BOLTZ_NET_0_1', 'pairs', [], ctx)
    expect(requested).toEqual([`${BOLTZ_NODE_NAME} https://api.boltz.exchange/v2/swap/submarine`])
  })

  it('is installed with the standards: the browser\'s own payments are answered, wears Integration L1 by Orivon, and a site is denied', async () => {
    const subsystem = createSubsystemContext({} as unknown as App)
    const standards = createStandardsService()
    publishStandards(subsystem, standards)
    publishRoutes(subsystem, { hub: { isApp: () => false, isRouted: () => false, profileFor: () => 'direct' } } as unknown as RouteService)
    const asked = vi.fn(async () => new Response(JSON.stringify(PAIRS)))
    installStandards(subsystem, { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: { integrationFor: async () => await Promise.resolve(mixedVerdict([], true)), integrationKnown: () => undefined }, verifier: {} as BuiltinVerifier, nodes: { fetchFor: () => asked, mayServeTunnelSite: () => true, esplora: ['https://esplora.test/api'], boltz: ENDPOINT } })
    expect(standards.providers.providersFor('BOLTZ_NET_0_1').map((provider) => provider.id)).toEqual([BOLTZ_PROVIDER_ID])
    expect(standards.connectionLevels.levelOf(BOLTZ_PROVIDER_ID)).toEqual({ level: 1, by: 'Orivon' })
    const pairs = await standards.router.callInternal('internal:browser', 'BOLTZ_NET_0_1', 'pairs', [], { onBehalfOf: SITE })
    expect(pairs).toMatchObject({ hash: PAIR_HASH, feeMilliPercent: 100 })
    expect(asked).toHaveBeenCalledWith(`${ENDPOINT}/v2/swap/submarine`, expect.anything())
    await expect(standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'BOLTZ_NET_0_1', fn: 'pairs', args: [] }, new AbortController().signal)).rejects.toMatchObject({ code: 'denied' })
    expect(asked).toHaveBeenCalledTimes(1)
  })
})
