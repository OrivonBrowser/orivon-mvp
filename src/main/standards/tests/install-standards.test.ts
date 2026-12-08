import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
import { GNOSIS_LIGHT_CLIENT_ID } from '../../integrations/builtins/network-nodes.js'
import { seedBuiltins } from '../../integrations/seed-builtins.js'
import { BTC_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION, WALLET_ADDRESS } from '../../../packages/wallet/integration/declaration.js'
import { ENS_PACKET_KEY, ENS_PACKET_PROVIDER, ENS_PACKET_ROW_ID, ensPacketRow } from '../../integrations/tests/ens-packet-row.test-helpers.js'
import { ORIGIN, grantFor, installed, nodeDeclaration, profile, resolverDeclaration } from '../../integrations/tests/support.js'
import { markDashboardSession } from '../../newtab/dashboard-sessions.js'
import type { DashboardService } from '../../newtab/dashboard-service.js'
import { createSubsystemContext, publishDashboard, publishIntegrationHealth, publishIntegrations, publishRoutes, publishStandards, type SubsystemContext } from '../../registry.js'
import type { RouteService } from '../../route/route-service.js'
import type { BuiltinVerifier } from '../builtin-providers/environment.js'
import type { CodeProvider } from '../router-types.js'
import { RESUME_DELAY_MS } from '../../announce/publishing-hold.js'
import { publishingReading } from '../../diagnostics/publishing-hook.js'
import type { IpfsPublishing } from '../../../protocols/verifier-host/keep-protocol.js'
import { ForgetEvents } from '../../verifier/forget-events.js'
import { installStandards } from '../install-standards.js'
import type { ConnectionRating } from '../connection-levels.js'
import { createStandardsService } from '../standards-service.js'

const SITE = 'https://bisq.eth'
const never = new AbortController().signal
/** The cryptocurrencies whose rows are on in every profile, by code: the wallet package's Bitcoin, Ethereum and Nostr. */
const WALLET_CRYPTOS = ['BTC_0_1', 'ETH_0_1', 'NOSTR_0_1']
const unavailable = { ok: false as const, failure: 'unavailable' as const, reason: 'this node does not keep files' }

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

function setup (score: PageScoreLookup['websiteScore'] = async () => ({ provider: 'Web3 Score', level: 3 }), routes?: RouteService, withRegistry = false, withEthNode = true) {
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
  }
  const verifier: BuiltinVerifier = {
    verifierCodePartition: vi.fn(() => 'code:test'),
    verifierEthRpc: vi.fn(async () => ({ ok: true as const, result: '0x1', answeredBy: { provider: 'helios' as const, proven: true } })),
    verifierNameForget: vi.fn(async () => ({ forgotten: 0 })),
    verifierNameRecords: vi.fn(async () => ({ ok: true as const, ownerDefault: null, records: [], provenance: { by: 'Helios', proven: true, block: 3 } })),
    verifierIpfsGet: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([1]) })),
    verifierIpfsFolder: vi.fn(async () => unavailable),
    verifierIpfsPins: vi.fn(async () => unavailable),
    verifierIpfsPublish: vi.fn(async () => unavailable),
    verifierRecordFetch: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([9]), identity: `arw:${'A'.repeat(43)}` }))
  }
  const lookup = vi.fn(score)
  const judged = integrationScoresOf()
  installStandards(ctx, { websiteScore: { websiteScore: lookup }, integrationScores: judged.scores, verifier })
  const node = ethNode()
  if (withEthNode) standards.providers.add(node)
  return { ctx, standards, verifier, lookup, integrations, judged, node }
}

const call = (code: string, fn: string, args: unknown[] = [], caller = SITE) => ({ ...topLevel(caller, Date.now(), 10_000), code, fn, args })

describe('installing the standards', () => {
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
    // The preview, publish and address groups of IPFS_0_2 are the browser's alone: their providers are core ones. Its read and store groups, and all of IPFS_0_1, are answered by the IPFS package's node page, installed as any integration is: the browser ships no provider for them.
    expect(standards.providers.coreFor('IPFS_0_2').map((provider) => provider.id)).toEqual(['builtin-ipfs-preview', 'builtin-ipfs-announce'])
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

  it('gives PAY_0_1 no provider of any kind: a payment is asked through pay.request alone, so use hands out no handle and a forged call reaches nothing', async () => {
    const { standards } = setup()
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    expect(standards.providers.providersFor('PAY_0_1')).toHaveLength(0)
    expect(standards.providers.coreFor('PAY_0_1')).toHaveLength(0)
    expect(standards.useRouter.hasProvider('PAY_0_1', SITE)).toBe(false)
    expect(await code(standards.useRouter.call(call('PAY_0_1', 'request'), never))).toBe('unavailable')
  })

  it('answers the publish and address groups through the browser\'s own provider, which announces nothing while no relay is set, and leaves a key to the node, which needs no way to make one', async () => {
    const { standards, verifier } = setup()
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    expect(standards.useRouter.hasProvider('IPFS_0_2', SITE)).toBe(true)
    expect(await code(standards.useRouter.call(call('IPFS_0_2', 'provide', [cid]), never))).toBe('unavailable')
    expect(await code(standards.useRouter.call(call('IPFS_0_2', 'provide', ['not a content id']), never))).toBe('invalid')
    expect(verifier.verifierIpfsPublish).not.toHaveBeenCalled()
    // No way to be reached is no reason to refuse a key: the call goes to the node, which here says it cannot (the stand-in's only answer).
    expect(await code(standards.useRouter.call(call('IPFS_0_2', 'keyCreate', ['site']), never))).toBe('unavailable')
    expect(verifier.verifierIpfsPublish).toHaveBeenCalledTimes(1)
    expect(verifier.verifierIpfsPublish).toHaveBeenCalledWith(expect.any(String), { op: 'key-create', label: 'site' }, expect.any(Number), expect.anything(), expect.anything(), undefined)
  })

  it('refuses to run before the standards have started, and a second time', () => {
    const ctx = createSubsystemContext({} as unknown as App)
    const inputs = { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: integrationScoresOf().scores, verifier: {} as BuiltinVerifier }
    expect(() => { installStandards(ctx, inputs) }).toThrow('have not started')
    publishStandards(ctx, createStandardsService())
    installStandards(ctx, inputs)
    expect(() => { installStandards(ctx, inputs) }).toThrow()
  })

  it('answers what keeps the IPFS node running for what it publishes, records what the node says in the profile, resumes it from there at the next start, and reports it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-install-standards-'))
    try {
      const node = { holds: [] as boolean[], ensured: 0, hold: (on: boolean) => { node.holds.push(on) }, ensure: async () => { node.ensured += 1 }, ready: () => true, onChange: () => () => {} }
      const said: IpfsPublishing = { op: 'publishing', keys: 'sealed', plainLeft: false, roots: 2, names: 1, republishes: { ok: 3, 'no-peer': 0, failed: 0, skipped: 0 } }
      const install = async (): Promise<NonNullable<ReturnType<typeof installStandards>>> => {
        const ctx = createSubsystemContext({} as unknown as App)
        publishStandards(ctx, createStandardsService())
        const hold = installStandards(ctx, { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: integrationScoresOf().scores, verifier: {} as BuiltinVerifier, profileFolder: folder, publishRelaySet: () => true, publishing: { node, ask: async () => said, switchOn: () => true, keyStorage: () => 'kept' } })
        if (hold === undefined) throw new Error('no hold was made')
        return hold
      }
      const first = await install()
      expect(node.ensured).toBe(0)
      await first.refresh()
      expect(node.holds.at(-1)).toBe(true)
      expect(JSON.parse(readFileSync(join(folder, 'ipfs-publishing.json'), 'utf8'))).toEqual({ version: 1, held: true })
      expect(publishingReading().keeping).toEqual({ announcing: 'on', keyStorage: 'kept', nodeKeys: 'sealed', plainLeft: false, held: true, roots: 2, names: 1, republishes: { ok: 3, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } })
      const next = await install()
      vi.useFakeTimers()
      const resuming = next.resume()
      await vi.advanceTimersByTimeAsync(RESUME_DELAY_MS)
      await resuming
      expect(node.ensured).toBe(1)
    } finally {
      vi.useRealTimers()
      rmSync(folder, { recursive: true, force: true })
    }
  })

  describe('what a Delete and a clear of cached data tell it', () => {
    const SAID: IpfsPublishing = { op: 'publishing', keys: 'sealed', plainLeft: false, roots: 2, names: 1, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 } }

    /** The standards installed over a node that holds, in a folder of its own, with the events a verifier would tell. */
    async function installed (deletes?: () => Record<string, number>) {
      const folder = mkdtempSync(join(tmpdir(), 'orivon-install-forgets-'))
      const state = { said: SAID, asked: 0 }
      const node = { holds: [] as boolean[], hold: (on: boolean) => { node.holds.push(on) }, ensure: async () => {}, ready: () => true, onChange: () => () => {} }
      const events = new ForgetEvents()
      const ctx = createSubsystemContext({} as unknown as App)
      publishStandards(ctx, createStandardsService())
      const hold = installStandards(ctx, {
        websiteScore: { websiteScore: async () => ({ provider: null, level: null }) },
        integrationScores: integrationScoresOf().scores,
        verifier: {} as BuiltinVerifier,
        profileFolder: folder,
        publishRelaySet: () => true,
        publishing: { node, ask: async () => { state.asked += 1; return state.said }, switchOn: () => true, keyStorage: () => 'kept' },
        forgets: events,
        ...(deletes === undefined ? {} : { deletes })
      })
      if (hold === undefined) throw new Error('no hold was made')
      return { hold, node, events, state, folder }
    }

    it('asks the node again what it keeps after announces or keys were removed, and holds it no longer when it keeps nothing', async () => {
      const { hold, events, state, folder } = await installed()
      try {
        await hold.refresh()
        expect(hold.held()).toBe(true)
        const before = state.asked
        state.said = { ...SAID, roots: 0, names: 0 }
        events.changed()
        await vi.waitFor(() => { expect(state.asked).toBeGreaterThan(before) })
        await vi.waitFor(() => { expect(hold.held()).toBe(false) })
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    })

    it('lets the node go and forgets what it said when cached data is cleared, without asking it', async () => {
      const { hold, events, state, node, folder } = await installed()
      try {
        await hold.refresh()
        const before = state.asked
        events.cleared()
        expect(hold.held()).toBe(false)
        expect(node.holds.at(-1)).toBe(false)
        expect(publishingReading().keeping).toMatchObject({ held: false, roots: 0, names: 0 })
        expect(state.asked).toBe(before)
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    })

    it('reports what Delete did as the counts it was given, and nothing when it was given none', async () => {
      const { folder } = await installed(() => ({ dropped: 2, 'not-reachable': 1 }))
      try {
        expect(publishingReading().delete).toEqual({ dropped: 2, 'not-reachable': 1 })
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
      const bare = await installed()
      try {
        expect(publishingReading().delete).toEqual({})
      } finally {
        rmSync(bare.folder, { recursive: true, force: true })
      }
    })
  })

  it('makes nothing to hold the node when it was not given the means', () => {
    const ctx = createSubsystemContext({} as unknown as App)
    publishStandards(ctx, createStandardsService())
    expect(installStandards(ctx, { websiteScore: { websiteScore: async () => ({ provider: null, level: null }) }, integrationScores: integrationScoresOf().scores, verifier: {} as BuiltinVerifier })).toBeUndefined()
    expect(publishingReading().keeping.held).toBe(false)
  })

  it('answers the same score through trust and through use, asking the lookup as the same caller', async () => {
    const { ctx, standards, lookup } = setup()
    const viaTrust = await ctx.websiteScore?.(SITE, 'ipfs://bafy')
    const viaUse = await standards.useRouter.call(call('WEB3_SCORE_0_1', 'websiteScore', ['ipfs://bafy']), never)
    expect(viaTrust).toEqual({ provider: 'Web3 Score', level: 3 })
    expect(viaUse).toEqual(viaTrust)
    expect(lookup.mock.calls).toEqual([[SITE, 'ipfs://bafy'], [SITE, 'ipfs://bafy']])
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
    expect(verifier.verifierEthRpc).not.toHaveBeenCalled()
  })

  it('answers a read of Ethereum, IPFS or Swarm for an installed app on a tunnel as unavailable, and reaches the host for no one else', async () => {
    const APP = 'https://app.example'
    const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? 'other')
    // An installed node refuses an app on a tunnel through the check every hosted provider is held to (`hosted-providers.test.ts`, "is not sent to a node for an app the person routed"); with no node, a read of Ethereum is unavailable.
    const routed = setup(undefined, routesOf([APP], [APP]), false, false)
    expect(await code(routed.standards.useRouter.call(call('ETH_NET_0_1_READONLY', 'chainId', [], APP), never))).toBe('unavailable')
    expect(await code(routed.standards.useRouter.call(call('IPFS_0_1', 'get', ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'], APP), never))).toBe('unavailable')
    expect(await code(routed.standards.useRouter.call(call('SWARM_0_1', 'get', ['ab'.repeat(32)], APP), never))).toBe('unavailable')
    expect(routed.verifier.verifierEthRpc).not.toHaveBeenCalled()
    expect(routed.verifier.verifierIpfsGet).not.toHaveBeenCalled()
    const direct = setup(undefined, routesOf([APP], []))
    expect(await direct.standards.useRouter.call(call('ETH_NET_0_1_READONLY', 'chainId', [], APP), never)).toBe(1)
    const website = setup(undefined, routesOf([], [SITE]))
    expect(await website.standards.useRouter.call(call('ETH_NET_0_1_READONLY', 'chainId'), never)).toBe(1)
    expect(website.node.call).toHaveBeenCalledOnce()
    expect(website.verifier.verifierEthRpc).not.toHaveBeenCalled()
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
    expect(verifier.verifierEthRpc).not.toHaveBeenCalled()
  })

  it('puts the registry in charge of the nodes: a node answers while its row is on, and the score provider, which has no row, always does', async () => {
    const { standards, integrations } = setup(undefined, undefined, true)
    const row = { id: GNOSIS_LIGHT_CLIENT_ID, key: 'GNOSIS_NET_0_1_READONLY' }
    expect(standards.useRouter.hasProvider('GNOSIS_NET_0_1', SITE)).toBe(true)
    integrations.change((entries) => setState(entries, row, 'off'))
    expect(standards.useRouter.hasProvider('GNOSIS_NET_0_1', SITE)).toBe(false)
    expect(standards.providers.providersFor('GNOSIS_NET_0_1')).toEqual([])
    expect(standards.useRouter.hasProvider('WEB3_SCORE_0_1', SITE)).toBe(true)
    integrations.change((entries) => setState(entries, row, 'on'))
    expect(standards.useRouter.hasProvider('GNOSIS_NET_0_1', SITE)).toBe(true)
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

    it('asks about nothing for a node that is not installed and for a built-in, whose level is the curated one', async () => {
      const { standards, judged } = withNode(PINNED)
      expect(await standards.connectionLevels.refresh('https://nowhere.example#bitcoin')).toBe('not rated')
      expect(await standards.connectionLevels.refresh('builtin-gnosis')).toEqual({ level: 2, by: 'Orivon' })
      expect(judged.asked).toEqual([])
    })
  })
})
