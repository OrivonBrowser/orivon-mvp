// The host serves a name of an installed resolver's namespace by asking that resolver through main: the reply is read as the records of a
// load, the provenance names the registry row, a change of the list applies to the next name, and a website in a tunnel's profile is
// refused a resolver that uses codes. The registry's fallback is untouched where no installed resolver is on.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { defineProtocol, describeProtocol } from '../../protocol.js'
import type { Protocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { afterBuiltIn, createIntegrationNames, withIntegrationNames } from '../integration-names.js'
import { reportingEthWait } from '../eth-wait.js'
import { LoadProgress } from '../../resolution/progress.js'
import type { StepReport } from '../../resolution/progress.js'
import { createNodeAsker } from '../node-asker.js'
import type { FromHost, HostConfig, NameResolverEntry, TunnelRoute } from '../protocol.js'
import { BUILTIN_ADDRESSES } from '../../builtin.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const dag = await buildDag({ 'index.html': '<h1>from a resolver</h1>' })
const CID = dag.root.toString()
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

const ENTRY: NameResolverEntry = { namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }
const ETH_ENTRY: NameResolverEntry = { namespace: '.eth', handle: 'r2', name: 'Other eth names', reaches: false }
const SAID = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [], provenance: { by: 'Helios', proven: true } }

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, namespaces: ['.fixturens'], nameResolvers: [ENTRY], ...overrides }
}

/** A host whose resolvers answer from `answers` (a handle's answer, or an error code) and whose calls are listed. */
async function hostWith (configOverrides: Partial<HostConfig> = {}, answers: Record<string, unknown> = { r1: SAID, r2: SAID }): Promise<{ readonly host: RunningHost, readonly calls: Array<Extract<FromHost, { type: 'code-call' }>> }> {
  const gateways = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gateways.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  const calls: Array<Extract<FromHost, { type: 'code-call' }>> = []
  let started: RunningHost | undefined
  const deps: HostDeps = {
    fetch: serve,
    routedFetch: () => serve,
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message) => {
      if (message.type !== 'code-call' || message.code !== 'NAMES_0_1') return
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
  const host = await startHost(config(configOverrides), deps)
  started = host
  running.push(host)
  return { host, calls }
}

async function get (port: number, host: string, tunnel?: TunnelRoute, partition = `https://${host}`): Promise<{ readonly status: number, readonly body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/', servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': partition, ...(tunnel === undefined ? {} : { 'x-orivon-route': tunnel }) } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }) })
    }).on('error', reject).end()
  })
}

describe('a name of an installed resolver\'s namespace', () => {
  it('loads the content the resolver said, with the registry row as the source, unproven whatever the reply claims', async () => {
    const { host, calls } = await hostWith()
    const page = await get(host.port, 'site.fixturens')
    expect(page).toEqual({ status: 200, body: expect.stringContaining('from a resolver') })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], provider: 'r1', onBehalfOf: 'load of site.fixturens' })
    const provenance = await host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens' })
    expect(provenance).toMatchObject({ resolver: 'name-resolver', pointers: [{ step: 'contenthash', provenance: { via: 'integration', provider: 'Fixture names', proven: false } }] })
  })

  it('asks the resolver in the page lane for the mount the loader asked for as the page the person opens, and in no lane for any other', async () => {
    const { host, calls } = await hostWith()
    await host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens', lane: 'page' })
    await host.answer({ kind: 'mount', host: 'other.fixturens', partition: 'https://other.fixturens' })
    expect(calls.map((call) => [call.args[0], call.lane])).toEqual([['site.fixturens', 'page'], ['other.fixturens', undefined]])
  })

  it('is asked of again in each partition, never answered from another\'s', async () => {
    const { host, calls } = await hostWith()
    await get(host.port, 'site.fixturens', undefined, 'https://one.example')
    await get(host.port, 'site.fixturens', undefined, 'https://two.example')
    expect(calls).toHaveLength(2)
  })

  it('answers a name the resolver has nothing for as not found, and one it could not answer as unavailable', async () => {
    const { host } = await hostWith({}, { r1: { ownerDefault: null, records: [] } })
    expect((await get(host.port, 'site.fixturens')).status).toBe(404)
    const down = await hostWith({}, { r1: 'unavailable' })
    expect((await get(down.host.port, 'site.fixturens')).status).not.toBe(200)
    expect(await down.host.answer({ kind: 'name-records', name: 'site.fixturens' })).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining('Fixture names') })
  })

  it('says on its not-found page, in words, which resolver gave no usable answer, and never a resolver\'s id', async () => {
    const { host } = await hostWith({}, { r1: { ownerDefault: null, records: [] } })
    const page = await get(host.port, 'site.fixturens')
    expect(page.status).toBe(404)
    expect(page.body).toContain('No record was found for site.fixturens: Fixture names gave no usable answer.')
    expect(page.body).not.toContain('name-resolver')
    expect(page.body).not.toContain('no usable record')
  })

  it('says on its not-found page that no resolver is on for the namespace, once the last one is switched off', async () => {
    const { host } = await hostWith()
    host.nameResolvers([])
    const page = await get(host.port, 'site.fixturens')
    expect(page.status).toBe(404)
    expect(page.body).toContain('No name resolver is on for .fixturens names, so site.fixturens cannot be looked up.')
    expect(page.body).not.toContain('no resolver handles')
  })

  it('is read from the next list as soon as the person changes it, with nothing served from the old one', async () => {
    const { host, calls } = await hostWith()
    expect((await get(host.port, 'site.fixturens')).status).toBe(200)
    host.nameResolvers([])
    expect((await get(host.port, 'site.fixturens')).status).toBe(404)
    host.nameResolvers([ENTRY])
    expect((await get(host.port, 'site.fixturens')).status).toBe(200)
    expect(calls).toHaveLength(2)
  })

  it('is refused to a tunnel profile\'s website when the resolver uses codes, and served when it uses none', async () => {
    const uses = await hostWith({ nameResolvers: [{ ...ENTRY, reaches: true }] })
    for (const tunnel of ['nym', 'socks5'] as const) {
      expect(await uses.host.answer({ kind: 'name-records', name: 'site.fixturens', route: tunnel })).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining('.fixturens names do not open through a tunnel yet') })
    }
    expect(uses.calls).toHaveLength(0)
    expect(await uses.host.answer({ kind: 'name-records', name: 'site.fixturens' })).toMatchObject({ ok: true })
    const plain = await hostWith()
    expect((await get(plain.host.port, 'site.fixturens', 'nym')).status).toBe(200)
  })
})

describe('the not-found page of a name that loaded before', () => {
  const NOT_HERE = '<code>https://site.fixturens</code>'
  const AS_ON_IPFS = '<code>ipfs://site.fixturens</code>'

  it('spells the name as the address bar does once its content came from IPFS, and as its origin before any did', async () => {
    const { host } = await hostWith()
    host.nameResolvers([])
    expect((await get(host.port, 'site.fixturens')).body).toContain(NOT_HERE)
    host.nameResolvers([ENTRY])
    expect((await get(host.port, 'site.fixturens')).status).toBe(200)
    host.nameResolvers([])
    expect((await get(host.port, 'site.fixturens')).body).toContain(AS_ON_IPFS)
  })

  it('spells a name an earlier run loaded the same way, from what main stored', async () => {
    const { host } = await hostWith({ nameSchemes: { 'site.fixturens': 'ipfs' }, nameResolvers: [] })
    expect((await get(host.port, 'site.fixturens')).body).toContain(AS_ON_IPFS)
  })

  it('goes back to the origin when main forgets the names, and ignores a scheme no protocol serves', async () => {
    const { host } = await hostWith({ nameSchemes: { 'site.fixturens': 'ipfs' }, nameResolvers: [] })
    host.nameSchemes({})
    expect((await get(host.port, 'site.fixturens')).body).toContain(NOT_HERE)
    host.nameSchemes({ 'site.fixturens': 'gopher' })
    expect((await get(host.port, 'site.fixturens')).body).toContain(NOT_HERE)
  })
})

describe('a resolver for a namespace a built-in protocol serves', () => {
  it('is not asked for a name the built-in resolver could not answer, such as every name while the light client is off', async () => {
    const { host, calls } = await hostWith({ nameResolvers: [ETH_ENTRY], fixtures: { 'fixture.eth': `ipfs://${CID}` } })
    expect((await get(host.port, 'fixture.eth')).status).toBe(200)
    expect((await get(host.port, 'other.eth')).status).not.toBe(200)
    expect(calls).toHaveLength(0)
  })

  it('changes nothing for a name when no installed resolver is on: the built-in failure is the one the person reads', async () => {
    const without = await hostWith({ nameResolvers: [] })
    const other = await hostWith({ nameResolvers: [ENTRY] })
    const reply = await without.host.answer({ kind: 'name-records', name: 'other.eth' })
    expect(reply).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(await other.host.answer({ kind: 'name-records', name: 'other.eth' })).toEqual(reply)
    expect(other.calls).toHaveLength(0)
  })
})

describe('an installed resolver of a namespace a built-in resolver serves, in the protocol\'s own list', () => {
  const ETH = describeProtocol({ id: 'eth-test', schemes: [], topLevelDomains: ['eth'] })
  const POSTED: FromHost[] = []
  const RECORDS = [{ type: 'ipfs', value: `ipfs://${CID}` }]

  function resolverOf (outcome: () => Promise<NameRecord[]>, available?: () => boolean): NameResolver {
    return { id: 'built-in', namespaces: ['.eth'], resolve: outcome, ...(available !== undefined && { available }) }
  }

  async function resolveWith (builtIn: NameResolver, reply: unknown = { ownerDefault: null, records: RECORDS }): Promise<{ readonly records: unknown, readonly asked: number, readonly resolver?: string }> {
    let asked = 0
    const names = createIntegrationNames([ETH_ENTRY], createNodeAsker((message) => { POSTED.push(message) }))
    const asker = { ask: async () => { asked++; return reply } }
    const [protocol] = withIntegrationNames([defineProtocol(ETH, { resolvers: [builtIn] })], { ...names, asker: asker as never }, { tunnelled: false, allowLoopback: false, budgetMs: () => 5000 })
    const registry = new ProtocolRegistry([protocol as Protocol])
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
    const names = createIntegrationNames([ETH_ENTRY], createNodeAsker((message) => { POSTED.push(message) }))
    const builtIn: NameResolver = { ...resolverOf(async () => []), title: 'ENS' }
    const [protocol] = withIntegrationNames([defineProtocol(ETH, { resolvers: [builtIn] })], names, { tunnelled: false, allowLoopback: false, budgetMs: () => 5000 })
    const composite = protocol?.resolvers[0] as NameResolver
    expect(composite.title).toBe('ENS, then Other eth names')
    names.set([])
    expect(composite.title).toBe('ENS')
    names.set([{ ...ETH_ENTRY, name: 'ENS' }])
    expect(composite.title).toBe('ENS, then ENS (installed resolver)')
  })

  it('hands the built-in resolver and the installed one the report of the step, as one resolver', async () => {
    const seen: [string, StepReport | undefined][] = []
    const asking = (id: string, records: NameRecord[]): NameResolver => ({ id, namespaces: ['.eth'], resolve: async (_name, _signal, report) => { seen.push([id, report]); return records } })
    const report: StepReport = () => {}
    await afterBuiltIn([asking('built-in', [])], asking('installed', [])).resolve('a.eth', undefined, report)
    expect(seen).toEqual([['built-in', report], ['installed', report]])
  })

  it('replaces the built-in resolver\'s last line and fraction with the installed one\'s before the installed one says anything', async () => {
    const progress = new LoadProgress()
    const step = progress.open({ stage: 'name', by: 'ENS, then Fixture names', label: 'Finding where a.eth points' })
    let seen: { detail: string | undefined, fraction: number | undefined } | undefined
    const builtIn: NameResolver = { id: 'built-in', title: 'ENS', namespaces: ['.eth'], resolve: async (_name, _signal, report) => { report?.('Reading the records at block 7', 0.5); return [] } }
    const installed: NameResolver = {
      id: 'installed',
      title: 'Fixture names',
      namespaces: ['.eth'],
      resolve: async () => {
        const [first] = progress.snapshot().steps
        seen = { detail: first?.detail, fraction: first?.fraction }
        return []
      }
    }
    await afterBuiltIn([builtIn], installed).resolve('a.eth', undefined, step.report)
    expect(seen).toEqual({ detail: 'Asking Fixture names', fraction: undefined })
  })

  it('lets the report handed to a resolver wrapped twice over reach the resolver inside, so it says its line in the step the registry opened', async () => {
    let said: string | undefined
    const progress = new LoadProgress()
    const inner: NameResolver = {
      ...resolverOf(async () => []),
      title: 'ENS',
      resolve: async (_name, _signal, report) => { report?.('asking the light client', 0.5); said = progress.snapshot().steps[0]?.detail; return [] }
    }
    const names = createIntegrationNames([], createNodeAsker((message) => { POSTED.push(message) }))
    const [protocol] = withIntegrationNames([defineProtocol(ETH, { resolvers: [reportingEthWait(inner, (message) => { POSTED.push(message) })] })], names, { tunnelled: false, allowLoopback: false, budgetMs: () => 5000 })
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

  it('is asked when no built-in resolver is available to be asked', async () => {
    const found = await resolveWith(resolverOf(async () => { throw new Error('never called') }, () => false))
    expect(found.asked).toBe(1)
    expect(found.records).toHaveLength(1)
  })
})

describe('the order of the installed resolvers of one namespace', () => {
  const ETH = describeProtocol({ id: 'eth-order', schemes: [], topLevelDomains: ['eth'] })
  const SOL = describeProtocol({ id: 'sol-order', schemes: [], topLevelDomains: ['sol'] })
  const entry = (namespace: string, handle: string, name: string): NameResolverEntry => ({ namespace, handle, name, reaches: false })

  /** The registry over `protocol` with the installed resolvers `entries`, each of which has records for a name unless its handle is in `empty`. `handles` is every resolver asked so far, in order. */
  function registryOver (protocol: Protocol, entries: readonly NameResolverEntry[], empty: readonly string[] = []): { readonly names: ReturnType<typeof createIntegrationNames>, readonly handles: string[], readonly resolve: (name: string) => Promise<{ readonly resolver?: string, readonly records: readonly NameRecord[] }> } {
    const handles: string[] = []
    const names = createIntegrationNames(entries, createNodeAsker(() => undefined))
    const asker = { ask: async (call: { readonly provider: string }) => { handles.push(call.provider); return { ownerDefault: empty.includes(call.provider) ? null : { type: 'ipfs', value: `ipfs://${CID}` }, records: [] } } }
    const [wrapped] = withIntegrationNames([protocol], { ...names, asker: asker as never }, { tunnelled: false, allowLoopback: false, budgetMs: () => 5000 })
    const registry = new ProtocolRegistry([wrapped as Protocol])
    return { names, handles, resolve: async (name) => await registry.resolve(name) }
  }

  it('asks the built-in resolver of .eth first, whatever the order the installed ones are in, and the installed ones only when it found nothing', async () => {
    const found = [{ type: 'ipfs', key: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'fixture' } } as unknown as NameRecord]
    const builtIn = (records: NameRecord[]): Protocol => defineProtocol(ETH, { resolvers: [{ id: 'built-in', namespaces: ['.eth'], resolve: async () => records } as NameResolver] })
    const first = entry('.eth', 'ra', 'First eth names')
    const second = entry('.eth', 'rb', 'Second eth names')
    for (const order of [[first, second], [second, first]]) {
      const answered = registryOver(builtIn(found), order)
      expect((await answered.resolve('bisq.eth')).resolver).toBe('built-in')
      expect(answered.handles).toEqual([])
    }
    const ahead = registryOver(builtIn([]), [first, second], ['ra'])
    await ahead.resolve('bisq.eth')
    expect(ahead.handles).toEqual(['ra', 'rb'])
    const behind = registryOver(builtIn([]), [second, first], ['ra'])
    await behind.resolve('bisq.eth')
    expect(behind.handles).toEqual(['rb'])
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
})

describe('the list of resolvers in the config', () => {
  it('keeps a well-formed entry and drops, on its own, one that is not', async () => {
    const bad = [{ namespace: 'fixturens', handle: 'r5', name: 'No dot', reaches: false }, { namespace: '.fixturens', handle: 'R!', name: 'Bad handle', reaches: false }, { namespace: '.fixturens', handle: 'r6', name: '', reaches: false }, { namespace: '.fixturens', handle: 'r7', name: 'No flag' }, null, 'r8']
    const { host, calls } = await hostWith({ nameResolvers: [...bad, ENTRY] as unknown as readonly NameResolverEntry[] })
    expect((await get(host.port, 'site.fixturens')).status).toBe(200)
    expect(calls.map((call) => call.provider)).toEqual(['r1'])
  })

  it('shows a resolver called like the light client under a qualified name', async () => {
    const { host } = await hostWith({ nameResolvers: [{ ...ENTRY, name: 'Helios' }] })
    await get(host.port, 'site.fixturens')
    const provenance = await host.answer({ kind: 'mount', host: 'site.fixturens', partition: 'https://site.fixturens' })
    expect(provenance).toMatchObject({ pointers: [{ provenance: { via: 'integration', provider: 'Helios (installed resolver)', proven: false } }] })
  })
})

describe('the namespaces the host claims from the list of resolvers', () => {
  const ORV: NameResolverEntry = { namespace: '.orv', handle: 'r9', name: 'Orivon IDs', reaches: false }
  const COM: NameResolverEntry = { namespace: '.com', handle: 'r10', name: 'Public names', reaches: false }
  const SOL: NameResolverEntry = { namespace: '.sol', handle: 'r11', name: 'Sol names', reaches: false }
  afterEach(() => { BUILTIN_ADDRESSES.claimNamespaces(undefined) })

  it('claims the namespace of each resolver it is started with, which a URL fence then holds', async () => {
    await hostWith({ nameResolvers: [ENTRY, ORV] })
    expect(BUILTIN_ADDRESSES.claimedByVerifier('id.orv')).toBe(true)
    expect(BUILTIN_ADDRESSES.claimedByVerifier('site.fixturens')).toBe(true)
    expect(BUILTIN_ADDRESSES.claimedByVerifier('example.org')).toBe(false)
  })

  it('claims again at each change of the list, so a namespace installed or removed while it runs is held or let go at once', async () => {
    const { host } = await hostWith({ nameResolvers: [ENTRY] })
    expect(BUILTIN_ADDRESSES.claimedByVerifier('id.orv')).toBe(false)
    host.nameResolvers([ENTRY, ORV])
    expect(BUILTIN_ADDRESSES.claimedByVerifier('id.orv')).toBe(true)
    host.nameResolvers([SOL])
    expect(BUILTIN_ADDRESSES.claimedByVerifier('id.orv')).toBe(false)
    expect(BUILTIN_ADDRESSES.claimedByVerifier('name.sol')).toBe(true)
    host.nameResolvers([])
    expect(BUILTIN_ADDRESSES.claimedByVerifier('name.sol')).toBe(false)
  })

  it('never claims a namespace ICANN delegates or a protocol serves, whatever the list holds: a claimed .com would fence every public site', async () => {
    const { host } = await hostWith({ nameResolvers: [COM, ETH_ENTRY, ORV] })
    expect(BUILTIN_ADDRESSES.claimedByVerifier('example.com')).toBe(false)
    expect(BUILTIN_ADDRESSES.pendingNamespaces()).toEqual(['.orv'])
    host.nameResolvers([COM, { ...ETH_ENTRY, namespace: '.onion' }, { ...ORV, handle: 'r12', namespace: '.localhost' }])
    expect(BUILTIN_ADDRESSES.pendingNamespaces()).toEqual([])
    expect(BUILTIN_ADDRESSES.claimedByVerifier('example.com')).toBe(false)
  })
})
