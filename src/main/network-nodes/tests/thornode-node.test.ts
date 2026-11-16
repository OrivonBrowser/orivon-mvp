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
import { THORNODE_OPERATORS } from '../../../payments/clients/thornode-operators.js'
import { createNodeConditions } from '../node-conditions.js'
import { NETWORK_NODES, NETWORK_NODE_PROVIDERS, THORNODE_NODE_ID, createNetworkNodes, isNetworkNodeRow, networkNodeRows } from '../builtins.js'
import type { NodeEnvironment } from '../builtins.js'
import { THORNODE_NODE_NAME, THORNODE_PROVIDER_ID, createThornodeProvider } from '../thornode-node.js'

const ENDPOINT = 'https://thornode.test'
const SECOND = 'https://thornode-two.test'
const OPERATORS = [{ operator: 'First', endpoint: ENDPOINT }, { operator: 'Second', endpoint: SECOND }]
const SITE = 'https://shop.example'
const NOW = 1_800_000_000_000
const HASH = 'AB'.repeat(32)
const DESTINATION = '0x1111111111111111111111111111111111111111'
const VAULT_ADDRESS = 'bc1qvaultaddress000000000000000000000000'
const registry = createStandardRegistry(OFFICIAL_MODULES)
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }

const QUOTE = {
  inbound_address: VAULT_ADDRESS,
  inbound_confirmation_seconds: 600,
  fees: { asset: 'ETH.ETH', affiliate: '0', outbound: '31000', liquidity: '6354', total: '37354', slippage_bps: 2, total_bps: 12 },
  expiry: NOW / 1000 + 900,
  dust_threshold: '10000',
  recommended_min_amount_in: '26000',
  expected_amount_out: '5214000',
  total_swap_seconds: 630
}
const VAULT = { chain: 'BTC', address: VAULT_ADDRESS, halted: false, global_trading_paused: false, chain_trading_paused: false, chain_lp_actions_paused: false, gas_rate: '3', gas_rate_units: 'satsperbyte', outbound_fee: '30000', dust_threshold: '10000' }
const STATUS = {
  planned_out_txs: [{ chain: 'ETH', to_address: DESTINATION.slice(2), coin: { asset: 'ETH.ETH', amount: '5100000' }, refund: false }],
  out_txs: [{ id: 'CD'.repeat(32), chain: 'ETH', to_address: DESTINATION, coins: [{ asset: 'ETH.ETH', amount: '5100000' }], memo: `OUT:${HASH}` }],
  stages: { inbound_observed: { completed: true }, inbound_finalised: { completed: true }, swap_status: { pending: false }, swap_finalised: { completed: true }, outbound_signed: { completed: true } }
}

const json = (value: unknown, status = 200): { body: string, status: number } => ({ body: JSON.stringify(value), status })

type Answers = (url: string) => { body: string, status: number } | Error | undefined

function rig (answers: Answers, overrides: Partial<Parameters<typeof createThornodeProvider>[0]> = {}) {
  const requests: string[] = []
  const logged: string[] = []
  const inits: Array<RequestInit | undefined> = []
  const report = { answered: vi.fn(), failed: vi.fn(), differed: vi.fn(), agreed: vi.fn() }
  const provider = createThornodeProvider({
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: 'internal:payments', onBehalfOf: SITE } : undefined,
    routedApp: () => false,
    siteTunnel: () => undefined,
    mayServeTunnelSite: () => true,
    operators: OPERATORS,
    log: (line) => { logged.push(line) },
    report,
    fetch: async (url, init) => {
      requests.push(url)
      inits.push(init)
      const answer = answers(url)
      if (answer === undefined) return new Response('not found', { status: 404 })
      if (answer instanceof Error) throw answer
      return new Response(answer.body, { status: answer.status })
    },
    ...overrides
  })
  const call = async (fn: string, ...args: unknown[]): Promise<unknown> => await provider.call('THORNODE_NET_0_1', fn, args, ctx)
  return { provider, call, requests, inits, report, logged }
}

const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? String(error))
const declared = (fn: string, value: unknown): boolean => registry.checkResult('THORNODE_NET_0_1', fn, value).ok
const ok: Answers = (url) => url.includes('/quote/swap') ? json(QUOTE) : url.endsWith('/inbound_addresses') ? json([VAULT]) : url.includes('/tx/status/') ? json(STATUS) : undefined

describe('THORNODE_NET_0_1 over THORNode', () => {
  it('answers each function of the module in the shape the module declares, amounts as strings', async () => {
    const { call } = rig(ok)
    const quote = await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000' })
    const vaults = await call('inboundAddresses')
    const status = await call('depositStatus', HASH)
    expect(declared('quote', quote)).toBe(true)
    expect(declared('inboundAddresses', vaults)).toBe(true)
    expect(declared('depositStatus', status)).toBe(true)
    expect(quote).toEqual({
      expectedAmountOut: '5214000',
      fees: { asset: 'ETH.ETH', affiliate: '0', outbound: '31000', liquidity: '6354', total: '37354', slippageBps: 2, totalBps: 12 },
      expiresAt: NOW + 900_000,
      inboundAddress: VAULT_ADDRESS,
      router: null,
      memo: null,
      dustThreshold: '10000',
      recommendedMinAmountIn: '26000',
      recommendedGasRate: null,
      gasRateUnits: null,
      inboundConfirmationSeconds: 600,
      outboundDelaySeconds: 0,
      totalSwapSeconds: 630
    })
    expect(vaults).toEqual([{ chain: 'BTC', address: VAULT_ADDRESS, router: null, halted: false, globalTradingPaused: false, chainTradingPaused: false, chainLpActionsPaused: false, gasRate: '3', gasRateUnits: 'satsperbyte', outboundFee: '30000', dustThreshold: '10000', agreedBy: ['First', 'Second'] }])
    expect(status).toMatchObject({ swapFinalised: true, outTxs: [{ amount: '5100000', kind: 'out' }], plannedOutTxs: [{ amount: '5100000', refund: false }] })
  })

  it('answers null for a deposit the node has not seen', async () => {
    const { call } = rig(() => ({ body: '{"message":"tx not found"}', status: 404 }))
    expect(await call('depositStatus', HASH)).toBeNull()
  })

  it('sends a quote with the pair and the amount alone, and the destination only when the request names it', async () => {
    const { call, requests } = rig(ok)
    await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000' })
    await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000', destination: DESTINATION, refundAddress: VAULT_ADDRESS })
    const [bare, named] = requests.map((url) => new URL(url).searchParams)
    expect([...bare?.keys() ?? []].sort()).toEqual(['amount', 'from_asset', 'to_asset'])
    expect([...named?.keys() ?? []].sort()).toEqual(['amount', 'destination', 'from_asset', 'refund_address', 'to_asset'])
    expect(requests.every((url) => url.startsWith(`${ENDPOINT}/thorchain/quote/swap?`))).toBe(true)
  })

  it('refuses what is not a well formed request as invalid before it asks, and says why in no words of the node', async () => {
    const { call, requests, report } = rig(ok)
    expect(await code(call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: 'ten' }))).toBe('invalid')
    expect(await code(call('quote', { fromAsset: 'BTC.BTC', toAsset: 'BTC.BTC', amount: '10' }))).toBe('invalid')
    expect(await code(call('quote', { fromAsset: 'not an asset', toAsset: 'ETH.ETH', amount: '10' }))).toBe('invalid')
    expect(await code(call('quote', null))).toBe('invalid')
    expect(await code(call('depositStatus', 'not a hash'))).toBe('invalid')
    expect(requests).toEqual([])
    expect(report.failed).not.toHaveBeenCalled()
    expect(await code(call('nothing'))).toBe('unavailable')
  })

  it('answers invalid when the node refuses the quote, which is not a failure of the node', async () => {
    const { call, report } = rig(() => json({ code: 3, message: 'swap amount too low' }, 400))
    expect(await code(call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '1' }))).toBe('invalid')
    expect(report.failed).not.toHaveBeenCalled()
  })

  it('answers unavailable when the node cannot answer or answers what is not an answer, and tells the row it failed', async () => {
    const down = rig(() => ({ body: 'busy', status: 503 }))
    expect(await code(down.call('inboundAddresses'))).toBe('unavailable')
    const reset = rig(() => new Error('reset'))
    expect(await code(reset.call('inboundAddresses'))).toBe('unavailable')
    const odd = rig(() => json({ expected_amount_out: 5 }))
    expect(await code(odd.call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '1' }))).toBe('unavailable')
    for (const { report } of [down, reset, odd]) expect(report.failed).toHaveBeenCalledTimes(1)
    const fine = rig(ok)
    await fine.call('inboundAddresses')
    expect(fine.report.agreed).toHaveBeenCalledTimes(1)
  })

  it('follows no redirect', async () => {
    const redirect = rig(() => ({ body: '', status: 302 }))
    expect(await code(redirect.call('inboundAddresses'))).toBe('unavailable')
    expect(redirect.requests.sort()).toEqual([`${ENDPOINT}/thorchain/inbound_addresses`, `${SECOND}/thorchain/inbound_addresses`].sort())
    expect(redirect.inits.map((init) => init?.redirect)).toEqual(['manual', 'manual'])
  })

  it('refuses a redirect the fetch reports as an opaque one, and the failure counts against the node', async () => {
    const opaque = rig(ok, { fetch: async () => ({ status: 0, type: 'opaqueredirect', ok: false, body: null }) as unknown as Response })
    expect(await code(opaque.call('inboundAddresses'))).toBe('unavailable')
    expect(opaque.report.failed).toHaveBeenCalledTimes(1)
  })
})

describe('the vaults of the THORChain node, over two operators', () => {
  const OTHER = 'bc1qanothervault00000000000000000000000'
  const byOperator = (second: (url: string) => ReturnType<Answers>): Answers => (url) => url.startsWith(SECOND) ? second(url) : ok(url)

  it('names a chain\'s vault only when both operators name it, and says which operators did', async () => {
    const { call } = rig(ok)
    expect(await call('inboundAddresses')).toMatchObject([{ chain: 'BTC', address: VAULT_ADDRESS, agreedBy: ['First', 'Second'] }])
  })

  it('names no vault for a chain the operators differ on, logs what each said, and tells the row that they differ', async () => {
    const { call, logged, report } = rig(byOperator((url) => url.endsWith('/inbound_addresses') ? json([{ ...VAULT, address: OTHER }]) : undefined))
    const vaults = await call('inboundAddresses')
    expect(vaults).toMatchObject([{ chain: 'BTC', address: null, router: null, agreedBy: [] }])
    expect(declared('inboundAddresses', vaults)).toBe(true)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(`First ${VAULT_ADDRESS}`)
    expect(logged[0]).toContain(`Second ${OTHER}`)
    expect(report.differed).toHaveBeenCalledTimes(1)
    expect(report.agreed).not.toHaveBeenCalled()
    expect(report.answered).not.toHaveBeenCalled()
    expect(report.failed).not.toHaveBeenCalled()
  })

  it('reads the row as working when the operators agree on the chains the build pays, whatever they differ on beside them', async () => {
    const { call, report } = rig((url) => url.endsWith('/inbound_addresses') ? json([VAULT, { ...VAULT, chain: 'DOGE', address: url.startsWith(SECOND) ? OTHER : VAULT_ADDRESS }]) : undefined)
    expect(await call('inboundAddresses')).toMatchObject([{ chain: 'BTC', agreedBy: ['First', 'Second'] }, { chain: 'DOGE', agreedBy: [] }])
    expect(report.agreed).toHaveBeenCalledTimes(1)
    expect(report.differed).not.toHaveBeenCalled()
  })

  it('is failing after three reads on which the operators differ, though quotes are answered between them, and works again once they agree', async () => {
    const conditions = createNodeConditions(() => NOW)
    let differ = true
    const split = rig(byOperator((url) => url.endsWith('/inbound_addresses') && differ ? json([{ ...VAULT, address: OTHER }]) : ok(url)), { report: conditions.reporter('row') })
    for (let asked = 0; asked < 2; asked += 1) {
      await split.call('inboundAddresses')
      await split.call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000' })
    }
    expect(conditions.failingOf('row')).toBeUndefined()
    await split.call('inboundAddresses')
    expect(conditions.failingOf('row')).toMatchObject({ reason: 'the operators differed on the vault 3 times' })
    differ = false
    await split.call('inboundAddresses')
    expect(conditions.failingOf('row')).toBeUndefined()
  })

  it('is unavailable while one operator does not answer, tells the row, and logs which', async () => {
    const { call, logged, report } = rig(byOperator(() => ({ body: 'busy', status: 503 })))
    expect(await code(call('inboundAddresses'))).toBe('unavailable')
    expect(report.failed).toHaveBeenCalledTimes(1)
    expect(logged.join('\n')).toContain('Second')
  })

  it('asks a quote and a status of the first operator alone', async () => {
    const { call, requests } = rig(ok)
    await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000' })
    await call('depositStatus', HASH)
    expect(requests.every((url) => url.startsWith(ENDPOINT))).toBe(true)
  })

  it('is unavailable when the list holds one operator, for the vaults of one server are no agreement', async () => {
    const { call } = rig(ok, { operators: [{ operator: 'First', endpoint: ENDPOINT }] })
    expect(await code(call('inboundAddresses'))).toBe('unavailable')
  })
})

describe('whom the THORChain node answers', () => {
  it('does not answer a payment made for an app the person routed through a tunnel', async () => {
    const routed = rig(ok, { routedApp: (origin) => origin === SITE })
    expect(await code(routed.call('inboundAddresses'))).toBe('unavailable')
    expect(routed.requests).toEqual([])
    const direct = rig(ok, { routedApp: () => false })
    expect(await code(direct.call('inboundAddresses'))).toBe('resolved')
  })

  it('answers a payment made for a website on a tunnel of its own only while the nodes may serve that tunnel', async () => {
    const asked: string[] = []
    const own = (mayServe: boolean) => rig(ok, { siteTunnel: (origin) => origin === SITE ? 'nym' : undefined, mayServeTunnelSite: (tunnel) => { asked.push(tunnel); return mayServe } })
    const refused = own(false)
    expect(await code(refused.call('inboundAddresses'))).toBe('unavailable')
    expect(refused.requests).toEqual([])
    expect(await code(own(true).call('inboundAddresses'))).toBe('resolved')
    expect(asked).toEqual(['nym', 'nym'])
  })

  it('does not look at the browser\'s own payments for an origin, and answers when nobody is served', async () => {
    const alone = rig(ok, { partiesOf: (context) => context === ctx ? { caller: 'internal:payments' } : undefined, routedApp: () => true, siteTunnel: () => 'nym', mayServeTunnelSite: () => false })
    expect(await code(alone.call('inboundAddresses'))).toBe('resolved')
  })

  it('is unavailable for a context the router did not hand out', async () => {
    const { provider } = rig(ok)
    expect(await code(provider.call('THORNODE_NET_0_1', 'inboundAddresses', [], { ...ctx, depth: 2 }))).toBe('unavailable')
  })
})

describe('the THORChain node as a built-in', () => {
  const requested: string[] = []
  const env = (overrides: Partial<NodeEnvironment> = {}): NodeEnvironment => ({
    now: () => NOW,
    partiesOf: (context) => context === ctx ? { caller: 'internal:payments' } : undefined,
    routedApp: () => false,
    siteTunnel: () => undefined,
    mayServeTunnelSite: () => true,
    esplora: ['https://esplora.test/api'],
    thornode: OPERATORS,
    callInternal: async () => { throw new Error('the THORChain node makes no nested call') },
    fetchFor: (name) => async (url) => { requested.push(`${name} ${url}`); return new Response(JSON.stringify([VAULT])) },
    ...overrides
  })

  it('is a row of the Network nodes list beside the Bitcoin one, keyed THORNODE_NET_0_1', () => {
    expect(NETWORK_NODES.map((node) => node.row.id)).toEqual(expect.arrayContaining(['builtin:esplora', THORNODE_NODE_ID]))
    expect(NETWORK_NODE_PROVIDERS).toMatchObject({ [THORNODE_NODE_ID]: THORNODE_PROVIDER_ID })
    expect(networkNodeRows()).toContainEqual({ builtIn: true, id: 'builtin:thornode', type: 'network-node', key: 'THORNODE_NET_0_1', name: 'THORNode (Nine Realms, Liquify)', provides: ['THORNODE_NET_0_1'], installedAt: 0 })
    expect(isNetworkNodeRow(THORNODE_NODE_ID)).toBe(true)
    expect(isNetworkNodeRow('builtin:esplora')).toBe(true)
    expect(isNetworkNodeRow('builtin:helios')).toBe(false)
  })

  it('asks for its fetch under its own name, so its route sign-in is its own, and wears Integration L1', async () => {
    const made = createNetworkNodes(env()).find((node) => node.rowId === THORNODE_NODE_ID)
    expect(made?.provider.id).toBe(THORNODE_PROVIDER_ID)
    expect(made?.rating).toEqual({ level: 1 })
    expect(await made?.provider.call('THORNODE_NET_0_1', 'inboundAddresses', [], ctx)).toHaveLength(1)
    expect(requested.sort()).toEqual([`${THORNODE_NODE_NAME} ${ENDPOINT}/thorchain/inbound_addresses`, `${THORNODE_NODE_NAME} ${SECOND}/thorchain/inbound_addresses`].sort())
  })

  it('asks the public operators when none is named, and names no vault on one operator\'s word', async () => {
    requested.length = 0
    const { thornode: _named, ...unnamed } = env()
    const made = createNetworkNodes(unnamed).find((node) => node.rowId === THORNODE_NODE_ID)
    expect(await code(Promise.resolve(made?.provider.call('THORNODE_NET_0_1', 'inboundAddresses', [], ctx)))).toBe(THORNODE_OPERATORS.length >= 2 ? 'resolved' : 'unavailable')
    expect(requested.sort()).toEqual(THORNODE_OPERATORS.map(({ endpoint }) => `${THORNODE_NODE_NAME} ${endpoint}/thorchain/inbound_addresses`).sort())
  })

  it('is installed with the standards: the browser\'s own payments are answered, wears Integration L1 by Orivon, and a site is denied', async () => {
    const subsystem = createSubsystemContext({} as unknown as App)
    const standards = createStandardsService()
    publishStandards(subsystem, standards)
    publishRoutes(subsystem, { hub: { isApp: () => false, isRouted: () => false, profileFor: () => 'direct' } } as unknown as RouteService)
    const asked = vi.fn(async () => new Response(JSON.stringify([VAULT])))
    installStandards(subsystem, { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: { integrationFor: async () => await Promise.resolve(mixedVerdict([], true)), integrationKnown: () => undefined }, verifier: {} as BuiltinVerifier, nodes: { fetchFor: () => asked, mayServeTunnelSite: () => true, esplora: ['https://esplora.test/api'], thornode: OPERATORS } })
    expect(standards.providers.providersFor('THORNODE_NET_0_1').map((provider) => provider.id)).toEqual([THORNODE_PROVIDER_ID])
    expect(standards.connectionLevels.levelOf(THORNODE_PROVIDER_ID)).toEqual({ level: 1, by: 'Orivon' })
    const vaults = await standards.router.callInternal('internal:browser', 'THORNODE_NET_0_1', 'inboundAddresses', [], { onBehalfOf: SITE })
    expect(vaults).toMatchObject([{ chain: 'BTC', halted: false }])
    expect(asked).toHaveBeenCalledWith(`${ENDPOINT}/thorchain/inbound_addresses`, expect.anything())
    expect(asked).toHaveBeenCalledWith(`${SECOND}/thorchain/inbound_addresses`, expect.anything())
    await expect(standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'THORNODE_NET_0_1', fn: 'inboundAddresses', args: [] }, new AbortController().signal)).rejects.toMatchObject({ code: 'denied' })
    expect(asked).toHaveBeenCalledTimes(2)
  })
})
