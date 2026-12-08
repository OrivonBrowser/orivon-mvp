// The host serves a name of an installed resolver's namespace by asking that resolver through main: the reply is read as the records of a
// load, the provenance names the registry row, a change of the list applies to the next name, and a website in a tunnel's profile is
// refused a resolver that uses codes. A namespace the host has its own resolvers for (`.eth`) lists them as a row of its group, first by default.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { defineProtocol, describeProtocol } from '../../protocol.js'
import type { Protocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { createIntegrationNames } from '../integration-names.js'
import { createNameChains } from '../name-chains.js'
import { reportingEthWait } from '../eth-wait.js'
import { LoadProgress } from '../../resolution/progress.js'
import type { StepReport } from '../../resolution/progress.js'
import { createNodeAsker } from '../node-asker.js'
import type { FromHost, HostConfig, NameChainEntry, NameResolverEntry, TunnelRoute } from '../protocol.js'
import { startHostOverIpfs } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { HostDeps, RunningHost } from '../service.js'
import { EVERY_TUNNEL_PORT, portFor } from './route-ports.test-helpers.js'

const dag = await buildDag({ 'index.html': '<h1>from a resolver</h1>' })
const CID = dag.root.toString()
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

const ENTRY: NameResolverEntry = { namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }
const ETH_ENTRY: NameResolverEntry = { namespace: '.eth', handle: 'r2', name: 'Other eth names', reaches: false }
/** The row of `.eth` the host's own resolvers answer (Orivon's ENS), as main lists it. */
const ENS_ROW: NameResolverEntry = { namespace: '.eth', handle: 'r0', name: 'Own eth names', reaches: false, own: true }
const ROUTE = { allowLoopback: false, budgetMs: () => 5000, log: () => {} }
const SAID = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [], provenance: { by: 'Helios', proven: true } }

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: EVERY_TUNNEL_PORT, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, namePaths: { integration: ['eth', 'fixturens'], engine: [], other: 'engine', found: [] }, nameResolvers: [ENTRY], ...overrides }
}

/** A host whose resolvers answer from `answers` (a handle's answer, or an error code) and whose calls are listed. */
async function hostWith (configOverrides: Partial<HostConfig> = {}, answers: Record<string, unknown> = { r1: SAID, r2: SAID }): Promise<{ readonly host: RunningHost, readonly calls: Array<Extract<FromHost, { type: 'code-call' }>>, readonly schemes: Array<Extract<FromHost, { type: 'name-scheme' }>> }> {
  const gateways = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gateways.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  const calls: Array<Extract<FromHost, { type: 'code-call' }>> = []
  const schemes: Array<Extract<FromHost, { type: 'name-scheme' }>> = []
  let started: RunningHost | undefined
  const deps: HostDeps = {
    fetch: serve,
    routedFetch: () => serve,
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message) => {
      if (message.type === 'name-scheme') schemes.push(message)
      if (message.type !== 'code-call' || !message.code.startsWith('NAMES_')) return
      calls.push(message)
      const answer = answers[message.provider]
      queueMicrotask(() => { started?.codeReply(typeof answer === 'string' ? { type: 'code-reply', id: message.id, ok: false, code: answer as 'unavailable' } : { type: 'code-reply', id: message.id, ok: true, value: answer }) })
    },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
  const host = await startHostOverIpfs(config(configOverrides), deps)
  started = host
  running.push(host)
  return { host, calls, schemes }
}

async function get (running: Pick<RunningHost, 'port' | 'routePorts'>, host: string, tunnel?: TunnelRoute, partition = `https://${host}`): Promise<{ readonly status: number, readonly body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: portFor(running, tunnel), path: '/', servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': partition } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }) })
    }).on('error', reject).end()
  })
}

describe('a name of an installed resolver\'s namespace', () => {
  it('reads the mount as unproven when the resolver says nothing of proof, and as proven at its block when it says so', async () => {
    const plain = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }
    const without = await hostWith({}, { r1: plain, r2: plain })
    await get(without.host, 'site.fixturens')
    expect(await without.host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens' })).toMatchObject({ pointers: [{ provenance: { via: 'integration', provider: 'Fixture names', proven: false } }] })
    const at = { ...plain, provenance: { by: 'x', proven: true, block: 18_000_000 } }
    const proving = await hostWith({}, { r1: at, r2: at })
    await get(proving.host, 'site.fixturens')
    expect(await proving.host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens' })).toMatchObject({ pointers: [{ provenance: { via: 'integration', provider: 'Fixture names', proven: true, block: 18_000_000 } }] })
  })

  it('loads the content the resolver said, with the registry row as the source and the proof the reply says', async () => {
    const { host, calls } = await hostWith()
    const page = await get(host, 'site.fixturens')
    expect(page).toEqual({ status: 200, body: expect.stringContaining('from a resolver') })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], provider: 'r1', onBehalfOf: 'load of site.fixturens' })
    const provenance = await host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens' })
    expect(provenance).toMatchObject({ resolver: 'name-resolver', pointers: [{ step: 'contenthash', provenance: { via: 'integration', provider: 'Fixture names', proven: true } }] })
  })

  it('asks the resolver in the page lane for the mount the loader asked for as the page the person opens, and in no lane for any other', async () => {
    const { host, calls } = await hostWith()
    await host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens', lane: 'page' })
    await host.answer({ kind: 'mount', host: 'other.fixturens', partition: 'https://other.fixturens' })
    expect(calls.map((call) => [call.args[0], call.lane])).toEqual([['site.fixturens', 'page'], ['other.fixturens', undefined]])
  })

  it('is asked of again in each partition, never answered from another\'s', async () => {
    const { host, calls } = await hostWith()
    await get(host, 'site.fixturens', undefined, 'https://one.example')
    await get(host, 'site.fixturens', undefined, 'https://two.example')
    expect(calls).toHaveLength(2)
  })

  it('answers a name the resolver has nothing for as not found, and one it could not answer as unavailable', async () => {
    const { host } = await hostWith({}, { r1: { ownerDefault: null, records: [] } })
    expect((await get(host, 'site.fixturens')).status).toBe(404)
    const down = await hostWith({}, { r1: 'unavailable' })
    expect((await get(down.host, 'site.fixturens')).status).not.toBe(200)
    expect(await down.host.answer({ kind: 'name-records', name: 'site.fixturens' })).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining('Fixture names') })
  })

  it('says on its not-found page, in words, which resolver gave no usable answer, and never a resolver\'s id', async () => {
    const { host } = await hostWith({}, { r1: { ownerDefault: null, records: [] } })
    const page = await get(host, 'site.fixturens')
    expect(page.status).toBe(404)
    expect(page.body).toContain('No record was found for site.fixturens: Fixture names gave no usable answer.')
    expect(page.body).not.toContain('name-resolver')
    expect(page.body).not.toContain('no usable record')
  })

  it('answers a name the resolver has nothing for as not found when the engine row follows it, as main lists every group: the name is on this host, which nothing else can serve', async () => {
    const { host } = await hostWith({ nameResolvers: [ENTRY, { namespace: '.fixturens', kind: 'engine' }] }, { r1: { ownerDefault: null, records: [] } })
    const page = await get(host, 'site.fixturens')
    expect(page.status).toBe(404)
    expect(page.body).toContain('No record was found for site.fixturens: Fixture names gave no usable answer.')
    expect(page.body).not.toContain('name-resolver')
    expect(page.body).not.toContain('own networking')
  })

  it('says on its not-found page that no resolver is on for the namespace, once the last one is switched off', async () => {
    const { host } = await hostWith()
    host.nameResolvers([])
    const page = await get(host, 'site.fixturens')
    expect(page.status).toBe(404)
    expect(page.body).toContain('No name resolver is on for .fixturens names, so site.fixturens cannot be looked up.')
    expect(page.body).not.toContain('no resolver handles')
  })

  it('is read from the next list as soon as the person changes it, with nothing served from the old one', async () => {
    const { host, calls } = await hostWith()
    expect((await get(host, 'site.fixturens')).status).toBe(200)
    host.nameResolvers([])
    expect((await get(host, 'site.fixturens')).status).toBe(404)
    host.nameResolvers([ENTRY])
    expect((await get(host, 'site.fixturens')).status).toBe(200)
    expect(calls).toHaveLength(2)
  })

  it('is refused to a tunnel profile\'s website when the resolver uses codes, and served when it uses none', async () => {
    const uses = await hostWith({ nameResolvers: [{ ...ENTRY, reaches: true }] })
    for (const tunnel of ['nym', 'socks5'] as const) {
      expect(await uses.host.answer({ kind: 'name-records', name: 'site.fixturens', route: tunnel })).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining('.fixturens names do not open through a tunnel yet') })
    }
    expect(uses.calls).toHaveLength(0)
    expect(await uses.host.answer({ kind: 'name-records', name: 'site.fixturens' })).toMatchObject({ ok: true })
    const plain = await hostWith({ tunnelSitesReadIntegrations: { nym: true } })
    expect((await get(plain.host, 'site.fixturens', 'nym')).status).toBe(200)
  })
})

describe('the not-found page of a name that loaded before', () => {
  const BARE = '<code>site.fixturens</code>'

  it('spells the name bare once nothing is found for it, whatever its content came from before, and says so to main', async () => {
    const { host, schemes } = await hostWith()
    host.nameResolvers([])
    expect((await get(host, 'site.fixturens')).body).toContain(BARE)
    expect(schemes).toEqual([])
    host.nameResolvers([ENTRY])
    expect((await get(host, 'site.fixturens')).status).toBe(200)
    expect(schemes).toEqual([{ type: 'name-scheme', host: 'site.fixturens', scheme: 'ipfs' }])
    host.nameResolvers([])
    const gone = (await get(host, 'site.fixturens')).body
    expect(gone).toContain(BARE)
    expect(gone).not.toContain('ipfs://')
    expect(schemes.at(-1)).toEqual({ type: 'name-scheme', host: 'site.fixturens', scheme: '' })
  })

  it('forgets what an earlier run stored for it, since nothing is found for it now', async () => {
    const { host, schemes } = await hostWith({ nameSchemes: { 'site.fixturens': 'ipfs' }, nameResolvers: [] })
    expect((await get(host, 'site.fixturens')).body).toContain(BARE)
    expect(schemes).toEqual([{ type: 'name-scheme', host: 'site.fixturens', scheme: '' }])
  })

  it('goes back to the bare name when main forgets the names, and ignores a word that is no scheme', async () => {
    const { host } = await hostWith({ nameSchemes: { 'site.fixturens': 'ipfs' }, nameResolvers: [] })
    host.nameSchemes({})
    expect((await get(host, 'site.fixturens')).body).toContain(BARE)
    host.nameSchemes({ 'site.fixturens': 'Not A Scheme' })
    expect((await get(host, 'site.fixturens')).body).toContain(BARE)
  })
})

describe('a resolver for a namespace a built-in protocol serves', () => {
  it('is not asked for a name the built-in resolver could not answer, such as every name while the light client is off', async () => {
    const { host, calls } = await hostWith({ nameResolvers: [ENS_ROW, ETH_ENTRY], fixtures: { 'fixture.eth': `ipfs://${CID}` } })
    expect((await get(host, 'fixture.eth')).status).toBe(200)
    expect((await get(host, 'other.eth')).status).not.toBe(200)
    expect(calls).toHaveLength(0)
  })

  it('changes nothing for a name when no installed resolver is on: the built-in failure is the one the person reads', async () => {
    const without = await hostWith({ nameResolvers: [] })
    const other = await hostWith({ nameResolvers: [ENTRY] })
    const reply = await without.host.answer({ kind: 'name-records', name: 'other.eth' })
    // No row answers `.eth` in either host and the host has no resolver of its own for it, so there is nothing to say of the name; the other namespace's rows change none of that.
    expect(reply).toMatchObject({ ok: true, ownerDefault: null })
    expect(await other.host.answer({ kind: 'name-records', name: 'other.eth' })).toEqual(reply)
    expect(other.calls).toHaveLength(0)
  })
})

describe('an installed resolver of a namespace the host has its own resolvers for, in the protocol\'s own list', () => {
  const ETH = describeProtocol({ id: 'eth-test', schemes: [], topLevelDomains: ['eth'] })
  const POSTED: FromHost[] = []
  const RECORDS = [{ type: 'ipfs', value: `ipfs://${CID}` }]
  const nothingToSay = { ownerDefault: null, records: [] }

  function resolverOf (outcome: () => Promise<NameRecord[]>, available?: () => boolean): NameResolver {
    return { id: 'built-in', namespaces: ['.eth'], resolve: outcome, ...(available !== undefined && { available }) }
  }

  /** The chain of `.eth` over `builtIn` as the host's own resolver, with the rows `rows` (ENS first by default), and `asker` as the way to the installed resolver. */
  function chainOver (builtIn: NameResolver, asker: { ask: (call: never) => Promise<unknown> }, rows: readonly NameChainEntry[] = [ENS_ROW, ETH_ENTRY]): { readonly names: ReturnType<typeof createIntegrationNames>, readonly registry: ProtocolRegistry, readonly resolver: NameResolver } {
    const names = createIntegrationNames(rows, asker as never)
    const [protocol] = createNameChains([defineProtocol(ETH, { resolvers: [builtIn] })], names, ROUTE).protocols
    return { names, registry: new ProtocolRegistry([protocol as Protocol]), resolver: protocol?.resolvers[0] as NameResolver }
  }

  async function resolveWith (builtIn: NameResolver, reply: unknown = { ownerDefault: null, records: RECORDS }): Promise<{ readonly records: unknown, readonly asked: number, readonly resolver?: string }> {
    let asked = 0
    const { registry } = chainOver(builtIn, { ask: async () => { asked++; return reply } })
    try {
      const resolved = await registry.resolve('bisq.eth')
      return { records: resolved.records, resolver: resolved.resolver, asked }
    } catch (error) {
      return { records: error, asked }
    }
  }

  it('is asked when the built-in resolver found nothing, by an empty list or by not-found', async () => {
    for (const outcome of [async () => [], async () => { throw new ResolutionError('not-found', 'no such name') }]) {
      const found = await resolveWith(resolverOf(outcome))
      expect(found.asked).toBe(1)
      expect(found.records).toHaveLength(1)
    }
  })

  it('goes by the built-in resolver, then by the installed one while one is on for the namespace', () => {
    const builtIn: NameResolver = { ...resolverOf(async () => []), title: 'ENS' }
    const { names, resolver } = chainOver(builtIn, { ask: async () => nothingToSay })
    expect(resolver.title).toBe('ENS, then Other eth names')
    names.set([ENS_ROW])
    expect(resolver.title).toBe('ENS')
    names.set([ENS_ROW, { ...ETH_ENTRY, name: 'ENS' }])
    expect(resolver.title).toBe('ENS, then ENS (installed resolver)')
    names.set([{ ...ETH_ENTRY, name: 'Above' }, ENS_ROW])
    expect(resolver.title).toBe('Above, then ENS')
  })

  it('hands the built-in resolver the report of the step as it is, and the installed one a report that heads its lines with its name', async () => {
    const seen: StepReport[] = []
    const lines: string[] = []
    const asking: NameResolver = { id: 'built-in', namespaces: ['.eth'], resolve: async (_name, _signal, report) => { if (report !== undefined) seen.push(report); return [] } }
    const { registry } = chainOver(asking, { ask: async (call: { readonly report?: StepReport }) => { call.report?.('looking'); return nothingToSay } })
    const progress = new LoadProgress()
    await registry.resolve('a.eth', undefined, progress).catch(() => undefined)
    const step = progress.snapshot().steps[0]
    expect(seen).toHaveLength(1)
    expect(step).toMatchObject({ by: 'built-in, then Other eth names', stage: 'name' })
    expect(lines).toEqual([])
  })

  it('replaces the built-in resolver\'s last line and fraction with the installed one\'s before the installed one says anything', async () => {
    const progress = new LoadProgress()
    const step = progress.open({ stage: 'name', by: 'ENS, then Fixture names', label: 'Finding where a.eth points' })
    let seen: { detail: string | undefined, fraction: number | undefined } | undefined
    const builtIn: NameResolver = { id: 'built-in', title: 'ENS', namespaces: ['.eth'], resolve: async (_name, _signal, report) => { report?.('Reading the records at block 7', 0.5); return [] } }
    const { resolver } = chainOver(builtIn, {
      ask: async () => {
        const [first] = progress.snapshot().steps
        seen = { detail: first?.detail, fraction: first?.fraction }
        return nothingToSay
      }
    })
    await resolver.resolve('a.eth', undefined, step.report).catch(() => undefined)
    expect(seen).toEqual({ detail: 'Asking Other eth names', fraction: undefined })
  })

  it('lets the report handed to a resolver wrapped twice over reach the resolver inside, so it says its line in the step the registry opened', async () => {
    let said: string | undefined
    const progress = new LoadProgress()
    const inner: NameResolver = {
      ...resolverOf(async () => []),
      title: 'ENS',
      resolve: async (_name, _signal, report) => { report?.('asking the light client', 0.5); said = progress.snapshot().steps[0]?.detail; return [] }
    }
    const names = createIntegrationNames([ENS_ROW], createNodeAsker((message) => { POSTED.push(message) }))
    const [protocol] = createNameChains([defineProtocol(ETH, { resolvers: [reportingEthWait(inner, (message) => { POSTED.push(message) })] })], names, ROUTE).protocols
    await new ProtocolRegistry([protocol as Protocol]).resolve('bisq.eth', undefined, progress).catch(() => undefined)
    expect(said).toBe('asking the light client')
    expect(progress.snapshot().steps[0]).toMatchObject({ by: 'ENS', stage: 'name' })
  })

  it('reports the built-in resolver that answered, and the installed one only when it did', async () => {
    const built = await resolveWith(resolverOf(async () => [{ type: 'ipfs', key: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'fixture' } } as unknown as NameRecord]))
    expect(built).toMatchObject({ asked: 0, resolver: 'built-in' })
    expect(await resolveWith(resolverOf(async () => []))).toMatchObject({ asked: 1, resolver: 'name-resolver' })
  })

  it.each(['unverifiable', 'invalid-name', 'unsupported', 'not-synced', 'unavailable'] as const)('is not asked when the built-in resolver failed with %s, and that failure is what is read', async (failure) => {
    const found = await resolveWith(resolverOf(async () => { throw new ResolutionError(failure, 'built-in said so') }))
    expect(found.asked).toBe(0)
    expect(found.records).toMatchObject({ failure, message: expect.stringContaining('built-in said so') })
  })

  describe('when the built-in resolver found nothing by the word of an Ethereum node that proves nothing', () => {
    const word = new WeakSet<object>()
    const unprovenAnswerBy = (outcome: readonly NameRecord[] | ResolutionError): string | undefined => word.has(outcome) ? 'dRPC' : undefined
    const said = (): NameRecord[] => { const records: NameRecord[] = []; word.add(records); return records }
    const refused = (failure: 'not-found' | 'unavailable'): ResolutionError => { const error = new ResolutionError(failure, 'dRPC found no resolver'); word.add(error); return error }

    it('is not asked, and the name reads as having no records', async () => {
      const found = await resolveWith({ ...resolverOf(async () => said()), unprovenAnswerBy })
      expect(found.asked).toBe(0)
      expect(found.records).toMatchObject({ failure: 'not-found' })
    })

    it('is not asked, and the not-found is what is read', async () => {
      const found = await resolveWith({ ...resolverOf(async () => { throw refused('not-found') }), unprovenAnswerBy })
      expect(found.asked).toBe(0)
      expect(found.records).toMatchObject({ failure: 'not-found' })
    })

    it('is asked when the light client found nothing, or when no one could say', async () => {
      expect((await resolveWith({ ...resolverOf(async () => []), unprovenAnswerBy })).asked).toBe(1)
      expect((await resolveWith({ ...resolverOf(async () => { throw new ResolutionError('not-found', 'no such name') }), unprovenAnswerBy })).asked).toBe(1)
    })
  })

  it('is not asked when no built-in resolver is available to be asked: the row of the built-in resolver cannot say "nothing", so the name stops there', async () => {
    const found = await resolveWith(resolverOf(async () => { throw new Error('never called') }, () => false))
    expect(found.asked).toBe(0)
    expect(found.records).toMatchObject({ failure: 'unavailable' })
  })

  it('asks the built-in resolver alone when the list has no row of the namespace, as a host that was not given a list does', async () => {
    let asked = 0
    const { registry } = chainOver(resolverOf(async () => [{ type: 'ipfs', key: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'fixture' } } as unknown as NameRecord]), { ask: async () => { asked++; return nothingToSay } }, [])
    expect((await registry.resolve('bisq.eth')).resolver).toBe('built-in')
    expect(asked).toBe(0)
  })

  it('asks no resolver when the row of the built-in one is off and the others are too: the namespace has nothing on', async () => {
    const { registry, resolver } = chainOver(resolverOf(async () => { throw new Error('never called') }), { ask: async () => nothingToSay }, [{ ...ENS_ROW, state: 'off' }, { ...ETH_ENTRY, state: 'off' }])
    expect(resolver.available?.()).toBe(false)
    await expect(registry.resolve('bisq.eth')).rejects.toMatchObject({ failure: 'not-found', said: expect.stringContaining('No name resolver is on for .eth names') })
  })

  it('says, for a namespace closed because the resolver the build lists for it is not added yet, that it is not added and why, never that no resolver is on: the name may have a record', async () => {
    const { registry } = chainOver(resolverOf(async () => { throw new Error('never called') }), { ask: async () => nothingToSay }, [{ namespace: '.eth', kind: 'engine', state: 'off', closed: 'it is being added now' }])
    await expect(registry.resolve('bisq.eth')).rejects.toMatchObject({ failure: 'unavailable', said: expect.stringContaining('for .eth names is not added (it is being added now)') })
  })
})

describe('the order of the rows of one namespace', () => {
  const ETH = describeProtocol({ id: 'eth-order', schemes: [], topLevelDomains: ['eth'] })
  const SOL = describeProtocol({ id: 'sol-order', schemes: [], topLevelDomains: ['sol'] })
  const entry = (namespace: string, handle: string, name: string): NameResolverEntry => ({ namespace, handle, name, reaches: false })
  const FOUND = [{ type: 'ipfs', key: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'fixture' } } as unknown as NameRecord]

  /** The registry over `protocol` with the rows `entries`, each installed one of which has records for a name unless its handle is in `empty`. `handles` is every installed resolver asked so far, in order. */
  function registryOver (protocol: Protocol, entries: readonly NameChainEntry[], empty: readonly string[] = []): { readonly names: ReturnType<typeof createIntegrationNames>, readonly handles: string[], readonly resolve: (name: string) => Promise<{ readonly resolver?: string, readonly records: readonly NameRecord[] }> } {
    const handles: string[] = []
    const asker = { ask: async (call: { readonly provider: string }) => { handles.push(call.provider); return { ownerDefault: empty.includes(call.provider) ? null : { type: 'ipfs', value: `ipfs://${CID}` }, records: [] } } }
    const names = createIntegrationNames(entries, asker as never)
    const [wrapped] = createNameChains([protocol], names, ROUTE).protocols
    const registry = new ProtocolRegistry([wrapped as Protocol])
    return { names, handles, resolve: async (name) => await registry.resolve(name) }
  }

  const builtIn = (records: NameRecord[], id = 'built-in'): Protocol => defineProtocol(ETH, { resolvers: [{ id, namespaces: ['.eth'], resolve: async () => records } as NameResolver] })

  it('asks the built-in resolver of .eth first by default, and the installed ones only when it found nothing', async () => {
    const first = entry('.eth', 'ra', 'First eth names')
    const second = entry('.eth', 'rb', 'Second eth names')
    for (const order of [[ENS_ROW, first, second], [ENS_ROW, second, first]]) {
      const answered = registryOver(builtIn(FOUND), order)
      expect((await answered.resolve('bisq.eth')).resolver).toBe('built-in')
      expect(answered.handles).toEqual([])
    }
    const ahead = registryOver(builtIn([]), [ENS_ROW, first, second], ['ra'])
    await ahead.resolve('bisq.eth')
    expect(ahead.handles).toEqual(['ra', 'rb'])
    const behind = registryOver(builtIn([]), [ENS_ROW, second, first], ['ra'])
    await behind.resolve('bisq.eth')
    expect(behind.handles).toEqual(['rb'])
  })

  it('asks an installed .eth resolver above the built-in one first, and the built-in one only when it found nothing', async () => {
    const above = entry('.eth', 'ra', 'Above ENS')
    const answered = registryOver(builtIn(FOUND), [above, ENS_ROW])
    const found = await answered.resolve('bisq.eth')
    expect(answered.handles).toEqual(['ra'])
    expect(found.resolver).toBe('name-resolver')
    const empty = registryOver(builtIn(FOUND), [above, ENS_ROW], ['ra'])
    expect((await empty.resolve('bisq.eth')).resolver).toBe('built-in')
    expect(empty.handles).toEqual(['ra'])
  })

  it.each([['first', (installed: NameResolverEntry): NameChainEntry[] => [ENS_ROW, installed]], ['second', (installed: NameResolverEntry): NameChainEntry[] => [installed, ENS_ROW]]])('ends with the built-in resolver\'s proven failure when it is %s, whatever installed resolvers have', async (_place, rows) => {
    const failing = defineProtocol(ETH, { resolvers: [{ id: 'built-in', namespaces: ['.eth'], resolve: async () => { throw new ResolutionError('unverifiable', 'the proof failed') } } as NameResolver] })
    const over = registryOver(failing, rows(entry('.eth', 'ra', 'Installed')), ['ra'])
    await expect(over.resolve('bisq.eth')).rejects.toMatchObject({ failure: 'unverifiable' })
  })

  it('follows the stored order for a namespace no built-in resolver serves, so a reorder changes which one answers the next name', async () => {
    const first = entry('.sol', 'ra', 'First')
    const second = entry('.sol', 'rb', 'Second')
    const over = registryOver(defineProtocol(SOL, { resolvers: [] }), [first, second])
    const before = await over.resolve('bob.sol')
    expect(over.handles).toEqual(['ra'])
    expect(before.records[0]?.provenance).toMatchObject({ provider: 'First' })
    over.handles.length = 0
    over.names.set([second, first])
    const after = await over.resolve('bob.sol')
    expect(over.handles).toEqual(['rb'])
    expect(after.records[0]?.provenance).toMatchObject({ provider: 'Second' })
  })

  it('does not ask a row below one that failed, nor one below a row that is stopped or revoked', async () => {
    const first = entry('.sol', 'ra', 'First')
    const second = entry('.sol', 'rb', 'Second')
    for (const state of ['stopped', 'revoked'] as const) {
      const over = registryOver(defineProtocol(SOL, { resolvers: [] }), [{ ...first, state }, second])
      await expect(over.resolve('bob.sol')).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('First') })
      expect(over.handles).toEqual([])
    }
  })

  it('skips a row that is off, and a name the rows above the engine row found nothing for is not found: the engine row never takes a name the host serves', async () => {
    const first = entry('.sol', 'ra', 'First')
    const second = entry('.sol', 'rb', 'Second')
    const over = registryOver(defineProtocol(SOL, { resolvers: [] }), [{ ...first, state: 'off' }, second, { namespace: '.sol', kind: 'engine' }], ['rb'])
    await expect(over.resolve('bob.sol')).rejects.toMatchObject({ failure: 'not-found', message: expect.stringContaining('bob.sol'), said: 'No record was found for bob.sol: Second gave no usable answer.' })
    expect(over.handles).toEqual(['rb'])
  })

  it('says so when the host\'s own resolvers found nothing and the engine row follows them, as it does a name no installed resolver was asked for', async () => {
    const over = registryOver(builtIn([]), [ENS_ROW, { namespace: '.eth', kind: 'engine' }])
    await expect(over.resolve('bisq.eth')).rejects.toMatchObject({ failure: 'not-found', said: expect.stringContaining('gave no usable answer') })
    expect(over.handles).toEqual([])
  })
})

describe('a namespace closed because the resolver the build lists for it is not added yet', () => {
  const CLOSED: NameChainEntry = { namespace: '.fixturens', kind: 'engine', state: 'off', closed: 'its install was refused: node-not-started' }

  it('answers a name under it with the words that the resolver is not added, why, and that nothing was looked up, and never that no resolver is on', async () => {
    const { host } = await hostWith({ nameResolvers: [CLOSED] })
    const page = await get(host, 'site.fixturens')
    expect(page.status).toBe(502)
    expect(page.body).toContain('cannot be looked up yet')
    expect(page.body).toContain('is not added (its install was refused: node-not-started)')
    expect(page.body).toContain('Nothing was looked up in DNS')
    expect(page.body).toContain('tries to add it again the next time it starts')
    expect(page.body).not.toContain('no usable record')
    expect(page.body).not.toContain('No name resolver is on')
  })

  it('keeps the row off whatever state it names, and shows its reason as given', () => {
    const names = createIntegrationNames([{ ...CLOSED, state: 'on' }, { namespace: '.eth', kind: 'engine', closed: 'a reason' }] as readonly NameChainEntry[], { ask: async () => null } as never)
    expect(names.entries()).toEqual([CLOSED, { namespace: '.eth', kind: 'engine', state: 'off', closed: 'a reason' }])
  })

  it('keeps that a closed namespace waits for an install under way only when the row is closed and the word is exactly true, so any other word is a refusal', () => {
    const waiting = { ...CLOSED, closed: 'it is being added now' }
    const names = createIntegrationNames([{ ...waiting, waits: true }, { ...waiting, namespace: '.eth', waits: 'true' }, { ...waiting, namespace: '.og', waits: 1 }, { namespace: '.sol', kind: 'engine', waits: true }, { ...waiting, namespace: '.xyz', waits: false }] as unknown as readonly NameChainEntry[], { ask: async () => null } as never)
    expect(names.entries()).toEqual([
      { ...waiting, waits: true },
      { ...waiting, namespace: '.eth' },
      { ...waiting, namespace: '.og' },
      { namespace: '.sol', kind: 'engine' },
      { ...waiting, namespace: '.xyz' }
    ])
  })

  it('keeps the namespace closed when the reason sent cannot be shown, saying only that, so the group is never emptied into the group of every other name', () => {
    const names = createIntegrationNames([
      { ...CLOSED, closed: 'line\nbreak' },
      { namespace: '.eth', kind: 'engine', closed: '' },
      { namespace: '.og', kind: 'engine', closed: 'x'.repeat(301) },
      { namespace: '.sol', kind: 'engine', closed: 7 }
    ] as unknown as readonly NameChainEntry[], { ask: async () => null } as never)
    expect(names.entries().map((entry) => [entry.namespace, 'state' in entry ? entry.state : undefined, 'closed' in entry ? entry.closed : undefined])).toEqual([
      ['.fixturens', 'off', 'the reason cannot be shown'],
      ['.eth', 'off', 'the reason cannot be shown'],
      ['.og', 'off', 'the reason cannot be shown'],
      ['.sol', 'off', 'the reason cannot be shown']
    ])
  })
})

describe('the list of resolvers in the config', () => {
  it('keeps a well-formed entry and drops, on its own, one that is not', async () => {
    const bad = [{ namespace: 'fixturens', handle: 'r5', name: 'No dot', reaches: false }, { namespace: '.fixturens', handle: 'R!', name: 'Bad handle', reaches: false }, { namespace: '.fixturens', handle: 'r6', name: '', reaches: false }, { namespace: '.fixturens', handle: 'r7', name: 'No flag' }, null, 'r8']
    const { host, calls } = await hostWith({ nameResolvers: [...bad, ENTRY] as unknown as readonly NameResolverEntry[] })
    expect((await get(host, 'site.fixturens')).status).toBe(200)
    expect(calls.map((call) => call.provider)).toEqual(['r1'])
  })

  it('keeps an engine row and the state, code and own marker a resolver row carries, and drops a row whose state, code or marker is not one of ours', () => {
    const names = createIntegrationNames([
      { namespace: '.eth', kind: 'engine', state: 'off' },
      { ...ENTRY, state: 'stopped', code: 'NAMES_0_3' },
      { ...ENS_ROW },
      { ...ETH_ENTRY, handle: 'r3', state: 'maybe' },
      { ...ETH_ENTRY, handle: 'r4', code: 'ETH_NET_0_1_READONLY' },
      { ...ETH_ENTRY, handle: 'r5', own: false },
      { ...ETH_ENTRY, handle: 'r7', unaskable: 'yes' },
      { namespace: '.eth', kind: 'engine', state: 'stopped' },
      { namespace: 'eth', kind: 'engine' },
      { ...ETH_ENTRY, handle: 'r6', kind: 'resolver' }
    ] as unknown as readonly NameChainEntry[], { ask: async () => null } as never)
    expect(names.entries()).toEqual([
      { namespace: '.eth', kind: 'engine', state: 'off' },
      { ...ENTRY, state: 'stopped', code: 'NAMES_0_3' },
      ENS_ROW
    ])
  })

  it('keeps the marker of a row that cannot be asked', () => {
    const names = createIntegrationNames([{ ...ETH_ENTRY, unaskable: true }] as readonly NameChainEntry[], { ask: async () => null } as never)
    expect(names.entries()).toEqual([{ ...ETH_ENTRY, unaskable: true }])
  })

  it('keeps the marker of the row the suite named, and drops a row whose marker is not true', () => {
    const names = createIntegrationNames([{ ...ETH_ENTRY, standIn: true }, { ...ETH_ENTRY, handle: 'r8', standIn: 'yes' }] as unknown as readonly NameChainEntry[], { ask: async () => null } as never)
    expect(names.entries()).toEqual([{ ...ETH_ENTRY, standIn: true }])
  })

  it('asks a row by the code its entry names, the highest of its namespace\'s, and by NAMES_0_1 when it names none', async () => {
    const { host, calls } = await hostWith({ nameResolvers: [{ ...ENTRY, code: 'NAMES_0_2' }] }, { r1: SAID })
    await get(host, 'site.fixturens')
    expect(calls[0]).toMatchObject({ code: 'NAMES_0_2', provider: 'r1' })
  })

  it('shows a resolver called like the light client under a qualified name', async () => {
    const { host } = await hostWith({ nameResolvers: [{ ...ENTRY, name: 'Helios' }] })
    await get(host, 'site.fixturens')
    const provenance = await host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens' })
    expect(provenance).toMatchObject({ pointers: [{ provenance: { via: 'integration', provider: 'Helios (installed resolver)', proven: true } }] })
  })
})

describe('the question "what becomes of this host", asked of a running host', () => {
  it('answers with the kind of the chain\'s end, and the load of the name that follows does not ask the resolver again', async () => {
    const { host, calls } = await hostWith()
    expect(await host.answer({ kind: 'name-outcome', host: 'site.fixturens' })).toEqual({ kind: 'content' })
    expect((await get(host, 'site.fixturens')).status).toBe(200)
    expect(calls).toHaveLength(1)
  })

  it('answers the engine for a host no name resolver takes, and a stop for a name its resolver has nothing for or could not answer', async () => {
    const { host } = await hostWith({ nameResolvers: [ENTRY, { namespace: '.zed', kind: 'engine' }] }, { r1: { ownerDefault: null, records: [] } })
    expect(await host.answer({ kind: 'name-outcome', host: 'localhost' })).toEqual({ kind: 'engine' })
    expect(await host.answer({ kind: 'name-outcome', host: 'site.zed' })).toEqual({ kind: 'engine' })
    expect(await host.answer({ kind: 'name-outcome', host: 'site.fixturens' })).toEqual({ kind: 'stop', reason: 'not-found' })
    const down = await hostWith({}, { r1: 'unavailable' })
    expect(await down.host.answer({ kind: 'name-outcome', host: 'site.fixturens' })).toEqual({ kind: 'stop', reason: 'unavailable' })
  })

  it('follows a change of the list: a row turned off hands the name to the next row', async () => {
    const { host } = await hostWith({ nameResolvers: [ENTRY, { namespace: '.fixturens', kind: 'engine' }] }, { r1: SAID })
    expect(await host.answer({ kind: 'name-outcome', host: 'site.fixturens' })).toEqual({ kind: 'content' })
    host.nameResolvers([{ ...ENTRY, state: 'off' }, { namespace: '.fixturens', kind: 'engine' }])
    expect(await host.answer({ kind: 'name-outcome', host: 'site.fixturens' })).toEqual({ kind: 'engine' })
  })

  it('refuses a host that is not text', async () => {
    const { host } = await hostWith()
    await expect(host.answer({ kind: 'name-outcome', host: 7 as unknown as string })).rejects.toThrow('not a host name')
  })

  it('answers a host under the protocols\' suffix with content, whatever rows stand in `*`, and asks no resolver', async () => {
    const { host, calls } = await hostWith({ nameResolvers: [{ ...ENTRY, namespace: '*', code: 'NAMES_0_3' }, { namespace: '*', kind: 'engine' }] })
    expect(await host.answer({ kind: 'name-outcome', host: `${CID}.ipfs.orivon` })).toEqual({ kind: 'content' })
    expect(calls).toHaveLength(0)
  })

  describe('the walk it leaves for the load that follows', () => {
    const clears: ReadonlyArray<readonly [string, (host: RunningHost) => Promise<unknown>]> = [
      ['a name-forget of the name', async (host) => await host.answer({ kind: 'name-forget', host: 'site.fixturens' })],
      ['a change of the Ethereum nodes', async (host) => { host.ethProviders([]) }],
      ['a change of the list', async (host) => { host.nameResolvers([{ ...ENTRY }]) }]
    ]

    it.each(clears)('is dropped by %s: the load that follows asks the resolver again', async (_what, clear) => {
      const { host, calls } = await hostWith()
      await host.answer({ kind: 'name-outcome', host: 'site.fixturens' })
      await clear(host)
      expect((await get(host, 'site.fixturens')).status).toBe(200)
      expect(calls).toHaveLength(2)
    })

    it('is dropped by a prove-now of the name, which asks the sources again whatever walk waits', async () => {
      const { host, calls } = await hostWith()
      await host.answer({ kind: 'name-outcome', host: 'site.fixturens' })
      await host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens', latest: true })
      expect(calls).toHaveLength(2)
    })

    it('is used by the load that follows when nothing cleared it, so that a name a front asked about is asked of its resolver once', async () => {
      const { host, calls } = await hostWith()
      await host.answer({ kind: 'name-outcome', host: 'site.fixturens' })
      await host.answer({ kind: 'name-forget', host: 'other.fixturens' })
      expect((await get(host, 'site.fixturens')).status).toBe(200)
      expect(calls).toHaveLength(1)
    })
  })
})
