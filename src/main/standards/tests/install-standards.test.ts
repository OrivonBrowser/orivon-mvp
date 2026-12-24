import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { Integration, WebsiteScore } from '../../../contracts/index.js'
import { topLevel } from '../../../standards/call-context.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { IntegrationKnown } from '../../../trust/score-mix.js'
import type { PageScoreLookup } from '../../browsing/page-score-lookup.js'
import { move, setState } from '../../../integrations/registry-edit.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { seedBuiltins } from '../../integrations/seed-builtins.js'
import { BTC_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION, WALLET_ADDRESS } from '../../../packages/wallet/integration/declaration.js'
import { TRANSFER_DECLARATION } from '../../../packages/wallet/transfer/declaration.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { ENS_PACKET_KEY, ENS_PACKET_PROVIDER, ENS_PACKET_ROW_ID, ensPacketRow } from '../../integrations/tests/ens-packet-row.test-helpers.js'
import { ORIGIN, grantFor, installed, nodeDeclaration, profile, resolverDeclaration } from '../../integrations/tests/support.js'
import { markDashboardSession } from '../../newtab/dashboard-sessions.js'
import type { DashboardService } from '../../newtab/dashboard-service.js'
import { createSubsystemContext, publishDashboard, publishIntegrationHealth, publishIntegrations, publishRoutes, publishStandards, type SubsystemContext } from '../../registry.js'
import type { RouteService } from '../../route/route-service.js'
import type { BuiltinVerifier } from '../builtin-providers/environment.js'
import type { CodeProvider } from '../router-types.js'
import { installStandards } from '../install-standards.js'
import { RATER, type ConnectionRating } from '../connection-levels.js'
import { createStandardsService } from '../standards-service.js'

const SITE = 'https://bisq.eth'
const never = new AbortController().signal
/** The cryptocurrencies whose rows are on in every profile, by code: the wallet package's Bitcoin, Ethereum and Nostr. */
const WALLET_CRYPTOS = ['BTC_0_1', 'ETH_0_1', 'NOSTR_0_1']

/** The two answers of the route hub that decide whether an origin is a routed app. */
function routesOf (apps: readonly string[], routed: readonly string[]): RouteService {
  return { hub: { isApp: (origin: string) => apps.includes(origin), isRouted: (origin: string) => routed.includes(origin) } } as unknown as RouteService
}

/** The integration side of the score providers, with the ratings `rate` gives the integrations they file under an identifier. */
function integrationScoresOf () {
  const rated = new Map<string, ConnectionRating>()
  const asked: string[] = []
  return {
    asked,
    rate: (id: string, rating: ConnectionRating): void => { rated.set(id, rating) },
    scores: {
      integrationFor: vi.fn(async (identity: IntegrationIdentity | undefined) => { const id = identity === undefined ? undefined : integrationIdOf(identity); if (id !== undefined) asked.push(id); return await Promise.resolve(mixedVerdict([], true)) }),
      integrationKnown: (identity: IntegrationIdentity): IntegrationKnown | undefined => {
        const id = integrationIdOf(identity) ?? ''
        const rating = asked.includes(id) ? rated.get(id) : undefined
        return rating === undefined ? undefined : { ...rating, address: 'https://scores.example/score', warnings: [], security: null }
      }
    }
  }
}

const HASH = `0x${'ab'.repeat(32)}`

/** An installed Ethereum node, as a row of the registry is: core ships none, so a read of Ethereum reaches whichever node the person has. */
function ethNode (): CodeProvider & { readonly call: ReturnType<typeof vi.fn> } {
  return { id: 'integration:fixture-eth#node', name: 'Fixture node', where: 'this computer', codes: ['ETH_NET_0_1'], call: vi.fn(async (_code: string, fn: string) => fn === 'sendRawTransaction' ? HASH : 1) }
}

function setup (score: PageScoreLookup['websiteScore'] = async () => ({ provider: 'Web3 Score', level: 3 }), routes?: RouteService, withRegistry = false, withEthNode = true, profileFolder?: string) {
  const ctx: SubsystemContext = createSubsystemContext({} as unknown as App)
  const standards = createStandardsService()
  publishStandards(ctx, standards)
  if (routes !== undefined) publishRoutes(ctx, routes)
  const integrations = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  if (withRegistry) {
    publishIntegrations(ctx, integrations)
    seedBuiltins(integrations, { modules: [] })
    // The Bitcoin, Ethereum and Nostr Cryptos are the wallet package's rows, added at a first start as installed ones.
    expect(integrations.install(installed(BTC_CRYPTO_DECLARATION, 'BTC_0_1', `https://${WALLET_ADDRESS}`)).ok).toBe(true)
    expect(integrations.install(installed(ETH_CRYPTO_DECLARATION, 'ETH_0_1', `https://${WALLET_ADDRESS}`)).ok).toBe(true)
    expect(integrations.install(installed(NOSTR_CRYPTO_DECLARATION, 'NOSTR_0_1', `https://${WALLET_ADDRESS}`)).ok).toBe(true)
    expect(integrations.install(installed(TRANSFER_DECLARATION, 'payment', `https://${WALLET_ADDRESS}`)).ok).toBe(true)
  }
  const verifier: BuiltinVerifier = {
    verifierCodePartition: vi.fn(() => 'code:test'),
    verifierNameForget: vi.fn(async () => ({ forgotten: 0 })),
    verifierNameRecords: vi.fn(async () => ({ ok: true as const, ownerDefault: null, records: [], provenance: { by: 'Helios', proven: true, block: 3 } })),
    verifierRecordFetch: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([9]), identity: `arw:${'A'.repeat(43)}` }))
  }
  const lookup = vi.fn(score)
  const judged = integrationScoresOf()
  installStandards(ctx, { websiteScore: { websiteScore: lookup }, integrationScores: judged.scores, verifier, ...(profileFolder === undefined ? {} : { profileFolder }) })
  const node = ethNode()
  if (withEthNode) standards.providers.add(node)
  return { ctx, standards, verifier, lookup, integrations, judged, node }
}

const call = (code: string, fn: string, args: unknown[] = [], caller = SITE) => ({ ...topLevel(caller, Date.now(), 10_000), code, fn, args })

describe('installing the standards', () => {
  it('deletes the record of model calls an earlier version kept, which names the sites that asked, with a write it never finished', () => {
    const folder = profile()
    for (const name of ['model-calls.json', 'model-calls.json.4321.tmp', 'history.json']) writeFileSync(join(folder, name), '{}')
    setup(undefined, undefined, false, true, folder)
    expect(['model-calls.json', 'model-calls.json.4321.tmp', 'history.json'].map((name) => existsSync(join(folder, name)))).toEqual([false, false, true])
  })

  it('adds the providers of the browser, the code only the browser answers, and rates the nodes', () => {
    const { standards } = setup(undefined, undefined, false, false)
    for (const code of ['WEB3_SCORE_0_1']) {
      expect(standards.providers.providersFor(code), code).toHaveLength(1)
      expect(standards.useRouter.hasProvider(code, SITE), code).toBe(true)
    }
    // Core ships no resolver of `.eth`: a names code has a provider once a resolver's row is added.
    expect(standards.providers.providersFor('NAMES_0_1')).toHaveLength(0)
    expect(standards.useRouter.hasProvider('NAMES_0_1', SITE)).toBe(false)
    // Core ships no Ethereum node: a read of Ethereum is answered by a node of the registry, the package's row among them.
    expect(standards.providers.providersFor('ETH_NET_0_1')).toHaveLength(0)
    expect(standards.providers.coreFor('ETH_NET_0_1')).toHaveLength(0)
    expect(standards.useRouter.hasProvider('ETH_NET_0_1', SITE)).toBe(false)
    expect(standards.providers.providersFor('CRYPTO_ACCESS_0_1')).toHaveLength(0)
    expect(standards.providers.coreFor('CRYPTO_ACCESS_0_1')).toHaveLength(1)
    expect(standards.useRouter.hasProvider('CRYPTO_ACCESS_0_1', SITE)).toBe(true)
    expect(standards.providers.providersFor('DATA_GATHERING_0_1')).toHaveLength(0)
    expect(standards.providers.coreFor('DATA_GATHERING_0_1')).toHaveLength(1)
    expect(standards.useRouter.hasProvider('DATA_GATHERING_0_1', SITE)).toBe(true)
    // Core registers no provider for any IPFS code: every group of the IPFS codes, previews included, is answered by the IPFS package's node page, installed as any integration is.
    expect(standards.providers.coreFor('IPFS_0_2')).toEqual([])
    expect(standards.providers.coreFor('IPFS_0_3')).toEqual([])
    expect(standards.providers.providersFor('IPFS_0_2')).toEqual([])
    expect(standards.providers.providersFor('IPFS_0_1')).toEqual([])
    expect(standards.providers.coreFor('IPFS_0_1')).toEqual([])
    expect(standards.providers.providersFor('WEB_FETCH_0_1')).toHaveLength(0)
    expect(standards.providers.coreFor('WEB_FETCH_0_1')).toHaveLength(1)
    expect(standards.connectionLevels.levelOf('builtin-ethereum')).toBe('not rated')
    expect(standards.connectionLevels.levelOf('builtin-ens')).toBe('not rated')
    expect(standards.connectionLevels.levelOf('builtin-ipfs')).toBe('not rated')
    expect(standards.connectionLevels.levelOf('builtin-swarm')).toBe('not rated')
  })

  it('gives no provider of this build a level of its own: what a row of the build shows is rated by a score provider, never by Orivon', () => {
    const { standards } = setup(undefined, undefined, false, false)
    const ids = describeBuiltins({ modules: OFFICIAL_MODULES }).map((row) => row.provider ?? row.id)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) {
      const level = standards.connectionLevels.levelOf(id)
      expect(level === 'not rated' ? level : level.by, id).not.toBe(RATER)
    }
  })

  it('gives PAY_0_1 no provider of any kind: a payment is asked through pay.request alone, so use hands out no handle and a forged call reaches nothing', async () => {
    const { standards } = setup()
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    expect(standards.providers.providersFor('PAY_0_1')).toHaveLength(0)
    expect(standards.providers.coreFor('PAY_0_1')).toHaveLength(0)
    expect(standards.useRouter.hasProvider('PAY_0_1', SITE)).toBe(false)
    expect(await code(standards.useRouter.call(call('PAY_0_1', 'request'), never))).toBe('unavailable')
  })

  it('refuses to run before the standards have started, and a second time', () => {
    const ctx = createSubsystemContext({} as unknown as App)
    const inputs = { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: integrationScoresOf().scores, verifier: {} as BuiltinVerifier }
    expect(() => { installStandards(ctx, inputs) }).toThrow('have not started')
    publishStandards(ctx, createStandardsService())
    installStandards(ctx, inputs)
    expect(() => { installStandards(ctx, inputs) }).toThrow()
  })

  it('answers the same score through trust and through use, asking the lookup as the same caller', async () => {
    const { ctx, standards, lookup } = setup()
    const viaTrust = await ctx.websiteScore?.(SITE, 'ipfs://bafy')
    const viaUse = await standards.useRouter.call(call('WEB3_SCORE_0_1', 'websiteScore', ['ipfs://bafy']), never)
    expect(viaTrust).toEqual({ provider: 'Web3 Score', level: 3 })
    expect(viaUse).toEqual(viaTrust)
    expect(lookup.mock.calls).toEqual([[SITE, 'ipfs://bafy', undefined], [SITE, 'ipfs://bafy', undefined]])
  })

  it('asks the score of a page in a tunnel through that tunnel, and nothing for a page whose way cannot be told', async () => {
    const { ctx, lookup } = setup()
    await ctx.websiteScore?.(SITE, 'ipfs://bafy', 'socks5')
    expect(lookup.mock.calls).toEqual([[SITE, 'ipfs://bafy', 'socks5']])
    expect(await ctx.websiteScore?.(SITE, 'ipfs://bafy', 'unknown')).toEqual({ provider: null, level: null })
    expect(lookup).toHaveBeenCalledTimes(1)
    // A page in no tunnel says so, so that no tab in one that shows the same website decides for it.
    await ctx.websiteScore?.(SITE, 'ipfs://bafy', 'own')
    expect(lookup).toHaveBeenLastCalledWith(SITE, 'ipfs://bafy', 'own')
  })

  it('answers no level when the score could not be had, and passes a limit on', async () => {
    const broken = setup(async () => { throw new Error('the provider is down') })
    expect(await broken.ctx.websiteScore?.(SITE, 'x')).toEqual({ provider: null, level: null } satisfies WebsiteScore)
    const limited = setup(async () => { throw Object.assign(new Error('slow'), { code: 'limit' }) })
    await expect(limited.ctx.websiteScore?.(SITE, 'x')).rejects.toMatchObject({ code: 'limit' })
  })

  it('serves a read of Ethereum through the profile a page asks for from the installed node, and core reads none for it', async () => {
    const { standards, verifier, node } = setup()
    expect(await standards.useRouter.call(call('ETH_NET_0_1_READONLY', 'chainId'), never)).toBe(1)
    expect(node.call).toHaveBeenCalledWith('ETH_NET_0_1', 'chainId', [], expect.objectContaining({ deadlineAt: expect.any(Number) }))
  })

  it('answers a read of Ethereum, IPFS or Swarm for an installed app on a tunnel as unavailable, and reaches the host for no one else', async () => {
    const APP = 'https://app.example'
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    // An installed node refuses an app on a tunnel through the check every hosted provider is held to (`hosted-providers.test.ts`, "is not sent to a node for an app the person routed"); with no node, a read of Ethereum is unavailable.
    const routed = setup(undefined, routesOf([APP], [APP]), false, false)
    expect(await code(routed.standards.useRouter.call(call('ETH_NET_0_1_READONLY', 'chainId', [], APP), never))).toBe('unavailable')
    expect(await code(routed.standards.useRouter.call(call('IPFS_0_1', 'get', ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'], APP), never))).toBe('unavailable')
    expect(await code(routed.standards.useRouter.call(call('SWARM_0_1', 'get', ['ab'.repeat(32)], APP), never))).toBe('unavailable')
    expect(routed.verifier.verifierRecordFetch).not.toHaveBeenCalled()
    const direct = setup(undefined, routesOf([APP], []))
    expect(await direct.standards.useRouter.call(call('ETH_NET_0_1_READONLY', 'chainId', [], APP), never)).toBe(1)
    const website = setup(undefined, routesOf([], [SITE]))
    expect(await website.standards.useRouter.call(call('ETH_NET_0_1_READONLY', 'chainId'), never)).toBe(1)
    expect(website.node.call).toHaveBeenCalledOnce()
  })

  it('fetches content by its address as the site that asked, never lets a page call the group a source answers, and refuses a record that is not content', async () => {
    const APP = 'https://app.example'
    const TXID = 'A'.repeat(43)
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    const { standards, verifier } = setup()
    expect(await standards.useRouter.call(call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID, '/doc.txt']), never)).toEqual({ bytes: new Uint8Array([9]), identity: `arw:${TXID}` })
    expect(verifier.verifierRecordFetch).toHaveBeenCalledWith(SITE, 'arw', TXID, '/doc.txt', 4 * 1024 * 1024, expect.any(Number), SITE, expect.any(AbortSignal), undefined)
    expect(await code(standards.useRouter.call(call('DATA_GATHERING_0_1', 'mount', ['arw', TXID, 'key']), never))).toBe('denied')
    expect(await code(standards.useRouter.call(call('DATA_GATHERING_0_1', 'fetch', ['https', 'https://example.com/']), never))).toBe('invalid')
    expect(verifier.verifierRecordFetch).toHaveBeenCalledOnce()
    const routed = setup(undefined, routesOf([APP], [APP]))
    expect(await code(routed.standards.useRouter.call(call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], APP), never))).toBe('unavailable')
    expect(routed.verifier.verifierRecordFetch).not.toHaveBeenCalled()
  })

  it('answers no .eth lookup from core, and lists no cryptocurrency code before an integration brings one', async () => {
    const { standards, verifier } = setup()
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    expect(await code(standards.useRouter.call(call('NAMES_0_1', 'resolve', ['bisq.eth']), never))).toBe('unavailable')
    expect(verifier.verifierNameRecords).not.toHaveBeenCalled()
    expect(await standards.useRouter.call(call('CRYPTO_ACCESS_0_1', 'supported'), never)).toEqual([])
  })

  it('gives the AI agent of the registry the row of the ENS package for a .eth name as it gives any caller, and asks the verifier host for no name itself: an agent follows no offchain gateway at the Ethereum node', async () => {
    const { standards, verifier, integrations } = setup(undefined, undefined, true)
    expect(integrations.install(ensPacketRow()).ok).toBe(true)
    expect(integrations.install(installed({ type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }, 'ai-agent', 'https://agent.example')).ok).toBe(true)
    const agent = integrations.entries().find((row) => row.type === 'ai-agent')?.principal
    expect(agent).toMatch(/^integration:/)
    expect(standards.providers.providersFor('NAMES_0_1').map((provider) => provider.id)).toEqual([ENS_PACKET_PROVIDER])
    expect(standards.useRouter.hasProvider('NAMES_0_1', agent as string)).toBe(true)
    expect(standards.useRouter.hasProvider('NAMES_0_1', SITE)).toBe(true)
    expect(verifier.verifierNameRecords).not.toHaveBeenCalled()
  })

  it('tells a page that keeping files is unavailable where the node lacks it', async () => {
    const { standards } = setup()
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    expect(await code(standards.useRouter.call(call('IPFS_0_1', 'add', [new Uint8Array([1])]), never))).toBe('unavailable')
    expect(await code(standards.useRouter.call(call('IPFS_0_1', 'pins'), never))).toBe('unavailable')
    expect(await code(standards.useRouter.call(call('SWARM_0_1', 'get', ['ab'.repeat(32)]), never))).toBe('unavailable')
  })

  it('sends a transaction a page signed to the installed node once, and answers the hash', async () => {
    const { standards, verifier, node } = setup()
    expect(await standards.useRouter.call(call('ETH_NET_0_1', 'sendRawTransaction', [new Uint8Array([2, 1])]), never)).toBe(HASH)
    expect(node.call).toHaveBeenCalledOnce()
    expect(node.call).toHaveBeenCalledWith('ETH_NET_0_1', 'sendRawTransaction', [new Uint8Array([2, 1])], expect.objectContaining({ deadlineAt: expect.any(Number) }))
  })

  it('answers the score provider, which has no row, whatever the registry holds, and no row of the Gnosis Chain client in core', async () => {
    const { standards, integrations } = setup(undefined, undefined, true)
    expect(standards.useRouter.hasProvider('GNOSIS_NET_0_1', SITE)).toBe(false)
    expect(standards.providers.providersFor('GNOSIS_NET_0_1')).toEqual([])
    expect(standards.useRouter.hasProvider('WEB3_SCORE_0_1', SITE)).toBe(true)
    expect(integrations.entries().some((row) => row.id === 'builtin:gnosis-light-client')).toBe(false)
    expect(await standards.useRouter.call(call('ETH_NET_0_1_READONLY', 'chainId'), never)).toBe(1)
  })

  it('puts the registry in charge of the ENS resolver too, and lists the cryptocurrencies whose rows are on', async () => {
    const { standards, integrations } = setup(undefined, undefined, true)
    const ens = { id: ENS_PACKET_ROW_ID, key: ENS_PACKET_KEY }
    expect(standards.useRouter.hasProvider('NAMES_0_1', SITE)).toBe(false)
    expect(integrations.install(ensPacketRow()).ok).toBe(true)
    expect(standards.useRouter.hasProvider('NAMES_0_1', SITE)).toBe(true)
    integrations.change((entries) => setState(entries, ens, 'off'))
    expect(standards.useRouter.hasProvider('NAMES_0_1', SITE)).toBe(false)
    integrations.change((entries) => setState(entries, ens, 'on'))
    expect(standards.useRouter.hasProvider('NAMES_0_1', SITE)).toBe(true)

    expect(await standards.useRouter.call(call('CRYPTO_ACCESS_0_1', 'supported'), never)).toEqual(WALLET_CRYPTOS)
    integrations.seedBuiltIns([{ builtIn: true, id: 'builtin:test-xmr', type: 'crypto', key: 'XMR_0_1', name: 'Monero', installedAt: 0 }])
    expect(await standards.useRouter.call(call('CRYPTO_ACCESS_0_1', 'supported'), never)).toEqual([...WALLET_CRYPTOS, 'XMR_0_1'])
    integrations.change((entries) => setState(entries, { id: 'builtin:test-xmr', key: 'XMR_0_1' }, 'off'))
    expect(await standards.useRouter.call(call('CRYPTO_ACCESS_0_1', 'supported'), never)).toEqual(WALLET_CRYPTOS)
  })

  /** The person's dashboard is the integration at `origin`; the returned function chooses another. */
  function chooseDashboard (ctx: SubsystemContext, origin: string): (origin: string) => void {
    let chosen = origin
    publishDashboard(ctx, { pick: () => ({ kind: 'integration', origin: chosen }) } as unknown as DashboardService)
    return (next) => { chosen = next }
  }

  /** The list call of a page of `SITE` whose tab runs in `session`. */
  const listFrom = (session: object) => ({ ...call('INTEGRATION_LIST_0_1', 'list'), page: { contents: () => ({ session }), stillOn: () => true } })

  it('lists the integrations with the health they have for themselves, never the payment a facilitator is stuck on', async () => {
    const { ctx, standards, integrations } = setup(undefined, undefined, true)
    const stuck = { status: 'failing' as const, reason: 'a payment is stuck: it is waiting for your signature', since: 7, strikes: 1 }
    publishIntegrationHealth(ctx, { healthOf: () => stuck, listedHealthOf: () => ({ status: 'working' }), serves: () => true, onChange: () => () => {} })
    chooseDashboard(ctx, SITE)
    const session = {}
    markDashboardSession(session, SITE)
    const listed = await standards.useRouter.call(listFrom(session), never) as Array<{ id: string, type: string, health: string, healthReason: string | null }>
    expect(listed.length).toBe(new Set(integrations.entries().filter((row) => row.widget === undefined).map((row) => row.id)).size)
    expect(listed.some((row) => row.type === 'payment')).toBe(true)
    for (const row of listed) expect(row, row.id).toMatchObject({ health: 'working', healthReason: null })
  })

  it('answers the list to the page of the dashboard in use alone, not to an ordinary tab of the same site, a call no page made, or a dashboard the person did not choose', async () => {
    const { ctx, standards } = setup(undefined, undefined, true)
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    const choose = chooseDashboard(ctx, SITE)
    const session = {}
    markDashboardSession(session, SITE)
    expect(await standards.useRouter.call(listFrom(session), never)).toBeInstanceOf(Array)
    expect(await code(standards.useRouter.call(call('INTEGRATION_LIST_0_1', 'list'), never))).toBe('denied')
    expect(await code(standards.useRouter.call(listFrom({}), never))).toBe('denied')
    choose('https://other.eth')
    expect(await code(standards.useRouter.call(listFrom(session), never))).toBe('denied')
  })

  it('does not list a browser-only code among the cryptocurrencies, though its row is on and no page can use it', async () => {
    const { standards, integrations } = setup(undefined, undefined, true)
    expect(integrations.entries().some((row) => row.type === 'crypto' && row.key === 'PASSWORD_0_1' && row.state === 'on')).toBe(true)
    expect(await standards.useRouter.call(call('CRYPTO_ACCESS_0_1', 'supported'), never)).toEqual(WALLET_CRYPTOS)
    expect(standards.useRouter.hasProvider('PASSWORD_0_1', SITE)).toBe(false)
  })

  it('pins no resolver first in .eth: the ENS resolver answers in the order of the rows, is moved and switched like any row, and no engine row is a provider', () => {
    const { standards, integrations } = setup(undefined, undefined, true)
    const ens = { id: ENS_PACKET_ROW_ID, key: ENS_PACKET_KEY }
    const mine = { id: `${ORIGIN}#mine`, key: '.eth' }
    const hosted = `integration:${ORIGIN}#mine`
    expect(integrations.install(ensPacketRow()).ok).toBe(true)
    expect(integrations.install(installed(resolverDeclaration('mine', ['.eth']), '.eth')).ok).toBe(true)
    const answering = (): string[] => standards.providers.providersFor('NAMES_0_1').map((provider) => provider.id)
    expect(answering()).toEqual([ENS_PACKET_PROVIDER, hosted])
    expect(integrations.change((entries) => move(entries, ens, 1)).ok).toBe(true)
    expect(answering()).toEqual([hosted, ENS_PACKET_PROVIDER])
    expect(integrations.change((entries) => move(entries, ens, 0)).ok).toBe(true)
    expect(standards.useRouter.hasProvider('NAMES_0_1', SITE)).toBe(true)

    integrations.change((entries) => move(entries, mine, 0))
    expect(answering()).toEqual([hosted, ENS_PACKET_PROVIDER])
    integrations.change((entries) => setState(entries, ens, 'off'))
    expect(answering()).toEqual([hosted])
    integrations.change((entries) => setState(entries, mine, 'off'))
    expect(answering()).toEqual([])
  })

  describe('the level of an installed provider', () => {
    const PINNED = 'sha256:' + 'ab'.repeat(32)
    const ROW = `${ORIGIN}#bitcoin`
    /** What the score providers file the node `ROW` under once its install pinned `PINNED`: the integration, as for any other. */
    const FILED = `integration:${'ab'.repeat(32)}#bitcoin`
    /** An installed Bitcoin node, whose declaration claims a connection level of its own, and a grant that pinned `bundleHash`. */
    function withNode (bundleHash: string | undefined) {
      const made = setup(undefined, undefined, true)
      const claimed = { connection: { level: 3, by: 'Orivon' }, connectionLevel: 3 }
      const declaration: Integration = { ...nodeDeclaration('bitcoin', ['BTC_NET_0_1']), ...claimed }
      expect(made.integrations.install(installed(declaration, 'BTC_NET_0_1')).ok).toBe(true)
      made.integrations.grants.put(grantFor(declaration, ORIGIN, bundleHash === undefined ? {} : { bundleHash }))
      return made
    }

    it('is what the Web3 Score providers say of the integration on the integration subject, whatever the node claims itself', async () => {
      const { standards, judged } = withNode(PINNED)
      expect(standards.connectionLevels.levelOf(ROW)).toBe('not rated')
      expect(await standards.connectionLevels.refresh(ROW)).toBe('not rated')
      expect(judged.asked).toEqual([FILED])
      judged.rate(FILED, { level: 1, by: 'Attila' })
      expect(standards.connectionLevels.levelOf(ROW)).toEqual({ level: 1, by: 'Attila' })
      expect(await standards.connectionLevels.refresh(ROW)).toEqual({ level: 1, by: 'Attila' })
    })

    it('can be Level 4, as the level of any integration can', async () => {
      const { standards, judged } = withNode(PINNED)
      await standards.connectionLevels.refresh(ROW)
      judged.rate(FILED, { level: 4, by: 'Attila' })
      expect(standards.connectionLevels.levelOf(ROW)).toEqual({ level: 4, by: 'Attila' })
    })

    it('knows the row by its principal as well', async () => {
      const { standards, judged } = withNode(PINNED)
      judged.rate(FILED, { level: 2, by: 'Attila' })
      expect(await standards.connectionLevels.refresh(`integration:${ROW}`)).toEqual({ level: 2, by: 'Attila' })
    })

    it('is filed under the declaration for a node whose install pinned no bundle, as for any integration that is only its declaration', async () => {
      const { standards, judged, integrations } = withNode(undefined)
      const filed = integrationIdOf({ kind: 'declaration', hash: integrations.grants.list()[0]?.declarationHash ?? '' })
      expect(await standards.connectionLevels.refresh(ROW)).toBe('not rated')
      expect(judged.asked).toEqual([filed])
    })

    it('asks about nothing for a node that is not installed and for a built-in, whose level is the curated one, if any', async () => {
      const { standards, judged } = withNode(PINNED)
      expect(await standards.connectionLevels.refresh('https://nowhere.example#bitcoin')).toBe('not rated')
      expect(await standards.connectionLevels.refresh('builtin-gnosis')).toBe('not rated')
      expect(judged.asked).toEqual([])
    })
  })
})
