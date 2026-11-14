// What a host believes of an installed name resolver: its records pass the checks ENS records pass, its count and sizes are bounded, and
// the source the records name is its registry row's name, never a word of its reply. The reply here is hostile on purpose.

import { describe, expect, it, vi } from 'vitest'
import { ResolutionError } from '../../resolution/records.js'
import type { StepReport } from '../../resolution/progress.js'
import type { NameRecord } from '../../resolution/records.js'
import { createIntegrationResolver, recordsOfReply } from '../integration-resolver.js'
import type { IntegrationResolverOptions } from '../integration-resolver.js'
import { createNodeAsker, NodeCallFailed } from '../node-asker.js'
import type { NodeCall } from '../node-asker.js'
import type { FromHost, NameResolverEntry } from '../protocol.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ENTRY: NameResolverEntry = { namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }
const SOURCE = { via: 'integration', provider: 'Fixture names', proven: false }

type Ask = (call: NodeCall, signal?: AbortSignal) => Promise<unknown>

function resolverOver (ask: Ask, entries: readonly NameResolverEntry[] = [ENTRY], overrides: Partial<IntegrationResolverOptions> = {}) {
  return createIntegrationResolver({ namespace: '.fixturens', entries: () => entries, asker: { ask }, tunnelled: false, allowLoopback: false, budgetMs: () => 45_000, ...overrides })
}

const answering = (reply: unknown): Ask => async () => reply

describe('recordsOfReply, for a reply that lies', () => {
  const hostile = {
    ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` },
    records: [
      { type: 'https', value: 'https://127.0.0.1/' },
      { type: 'rumour', value: 'whatever' },
      { type: 'ipfs', value: `ipfs://${CID}` },
      ...Array.from({ length: 10_000 }, () => ({ type: 'ipfs', value: `ipfs://${CID}` }))
    ],
    provenance: { by: 'Helios', proven: true, block: 5 }
  }

  it('names the registry row as the source, unproven, whatever provenance and provider the reply claims', async () => {
    const records = await recordsOfReply({ ...hostile, provider: 'Helios', proven: true }, ENTRY, false)
    expect(records.length).toBeGreaterThan(0)
    for (const record of records) expect(record.provenance).toEqual(SOURCE)
  })

  it('refuses the loopback record, drops the unknown type and caps the list', async () => {
    const records = await recordsOfReply(hostile, ENTRY, false)
    expect(records.some((record) => record.pointer.kind === 'url')).toBe(false)
    expect(records.map((record) => record.type)).not.toContain('rumour')
    expect(records.length).toBeLessThanOrEqual(1 + 16)
    expect(records[0]).toMatchObject({ type: 'contenthash', pointer: { kind: 'ipfs', cid: CID } })
  })

  it('reads at most sixteen records however many it was given, before any is parsed', async () => {
    const seen = vi.fn()
    const many = Array.from({ length: 10_000 }, (_, index) => ({ get type () { seen(index); return 'ipfs' }, value: `ipfs://${CID}` }))
    await recordsOfReply({ ownerDefault: null, records: many }, ENTRY, false)
    expect(seen).toHaveBeenCalledTimes(16)
  })

  it('names the resolver by the qualified name of its row when the row is called like one of Orivon\'s own sources', async () => {
    const [record] = await recordsOfReply({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }, { ...ENTRY, name: 'Helios' }, false)
    expect(record?.provenance).toEqual({ via: 'integration', provider: 'Helios (installed resolver)', proven: false })
  })
})

describe('recordsOfReply, the checks an ENS record passes', () => {
  const records = async (reply: unknown, allowLoopback = false): Promise<NameRecord[]> => await recordsOfReply(reply, ENTRY, allowLoopback)

  it('takes the default only as the pointer an ENS contenthash can be', async () => {
    const kinds = async (type: string, value: string): Promise<string[]> => (await records({ ownerDefault: { type, value }, records: [] })).map((record) => record.pointer.kind)
    expect(await kinds('ipfs', `ipfs://${CID}`)).toEqual(['ipfs'])
    expect(await kinds('ipns', 'ipns://docs.example')).toEqual(['dnslink'])
    expect(await kinds('arw', `ar://${'A'.repeat(43)}`)).toEqual(['arweave'])
    // Kinds a text record may name but a contenthash cannot, and a value that is not the type's own form.
    expect(await kinds('magnet', `magnet:?xt=urn:btih:${'0a'.repeat(20)}`)).toEqual([])
    expect(await kinds('https', 'https://site.example/')).toEqual([])
    expect(await kinds('ddoc', `sha256:${'ab'.repeat(32)}`)).toEqual([])
    expect(await kinds('ipfs', 'https://site.example/')).toEqual([])
    expect(await kinds('ipfs', `ipns://${CID}`)).toEqual([])
    expect(await kinds('bzz', `bzz://${'ab'.repeat(64)}`)).toEqual([])
  })

  it('takes a web3 record as the contract that serves the name, in the form NAMES_0_2 writes it, and a default of that type too', async () => {
    const address = `0x${'ab'.repeat(20)}`
    const found = await records({ ownerDefault: { type: 'web3', value: `web3://${address}` }, records: [{ type: 'web3', value: `web3://${address}:333` }, { type: 'ipfs', value: `ipfs://${CID}` }] })
    expect(found.map((record) => [record.type, record.key, record.pointer])).toEqual([
      ['contenthash', undefined, { kind: 'web3', address, chain: 'eth' }],
      ['web3', 'contentcontract', { kind: 'web3', address, chain: 'es-m' }],
      ['ipfs', 'content.ipfs', { kind: 'ipfs', cid: CID }]
    ])
    for (const record of found) expect(record.provenance).toEqual(SOURCE)
  })

  it('drops a web3 record that is no contract, and a default of that type that is not the form its type writes, and keeps one on another chain with its chain', async () => {
    const address = `0x${'ab'.repeat(20)}`
    const reply = (ownerDefault: unknown, values: readonly string[]): unknown => ({ ownerDefault, records: values.map((value) => ({ type: 'web3', value })) })
    expect(await records(reply(null, ['vitalik.eth', `web3://${address}/index.html`, `web3://${address}?x=1`, '', `web3://${address.slice(0, -1)}`]))).toEqual([])
    expect((await records(reply(null, [`web3://${address}:10`]))).map((record) => record.pointer)).toEqual([{ kind: 'web3', address, chain: '10' }])
    expect(await records(reply({ type: 'web3', value: address }, []))).toEqual([])
  })

  it('gives the default the type of the Site Owner Default and a text record the key ENS reads it from', async () => {
    const found = await records({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [{ type: 'ipfs', value: `ipfs://${CID}` }, { type: 'https', value: 'https://site.example/' }] })
    expect(found.map((record) => [record.type, record.key])).toEqual([['contenthash', undefined], ['ipfs', 'content.ipfs'], ['https', 'content.https']])
  })

  it('drops a record its parser refuses, a value too long to be one, and a type ENS has no key for', async () => {
    const found = await records({
      ownerDefault: null,
      records: [
        { type: 'ipfs', value: 'not a cid' },
        { type: 'ipfs', value: `ipfs://${CID}`.padEnd(2049, 'a') },
        { type: 'link', value: 'https://site.example/' },
        { type: 'contentHash', value: `ipfs://${CID}` },
        { type: 'contenthash', value: `ipfs://${CID}` },
        { type: 5, value: 'x' },
        { type: 'ipfs', value: 5 },
        'ipfs',
        null,
        { type: 'https', value: 'https://user:secret@site.example/' },
        { type: 'https', value: 'https://site.example:8443/' },
        { type: 'http', value: 'http://192.168.0.1/' },
        { type: 'https', value: 'https://printer.local/' },
        { type: 'https', value: 'https://site.example/' }
      ]
    })
    expect(found.map((record) => record.pointer.kind === 'url' ? record.pointer.url : record.pointer.kind)).toEqual(['https://site.example/'])
  })

  it('honours a server on this computer only where the build allows it', async () => {
    const reply = { ownerDefault: null, records: [{ type: 'https', value: 'https://127.0.0.1/' }] }
    expect(await records(reply)).toEqual([])
    expect(await records(reply, true)).toHaveLength(1)
  })

  it.each([undefined, null, 'records', 5, [], { ownerDefault: null }, { ownerDefault: null, records: 'ipfs' }, { ownerDefault: null, records: {} }])('refuses %j, which is not a reply with records', async (reply) => {
    await expect(records(reply)).rejects.toMatchObject({ failure: 'unavailable' })
  })
})

describe('the resolver of a namespace', () => {
  it('asks each installed resolver of the namespace in the person\'s order, through its handle, for the load of the name', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    const other: NameResolverEntry = { namespace: '.sol', handle: 'r2', name: 'Other', reaches: false }
    const second: NameResolverEntry = { ...ENTRY, handle: 'r3', name: 'Second' }
    await resolverOver(ask, [ENTRY, other, second]).resolve('site.fixturens')
    expect(ask.mock.calls.map(([call]) => [call.provider, call.args[0], call.onBehalfOf])).toEqual([['r1', 'site.fixturens', 'load of site.fixturens'], ['r3', 'site.fixturens', 'load of site.fixturens']])
  })

  it('asks in the page lane for a resolution made for a page the person opened, to every resolver of the namespace, and in none for any other', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    const second: NameResolverEntry = { ...ENTRY, handle: 'r3', name: 'Second' }
    await resolverOver(ask, [ENTRY, second]).resolve('site.fixturens', undefined, undefined, { lane: 'page' })
    await resolverOver(ask, [ENTRY]).resolve('other.fixturens', undefined, undefined, { ccipRead: false })
    await resolverOver(ask, [ENTRY]).resolve('plain.fixturens')
    expect(ask.mock.calls.map(([call]) => call.lane)).toEqual(['page', 'page', undefined, undefined])
    expect(ask.mock.calls.slice(2).every(([call]) => !Object.keys(call).includes('lane'))).toBe(true)
  })

  it('answers with the first resolver that has records, and goes on past one that has none or fails', async () => {
    const replies: Record<string, unknown> = { r1: { ownerDefault: null, records: [] }, r2: new NodeCallFailed('unavailable', 'down'), r3: { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] } }
    const asked: string[] = []
    const ask: Ask = async (call) => {
      asked.push(call.provider)
      const reply = replies[call.provider]
      if (reply instanceof Error) throw reply
      return reply
    }
    const entries = ['r1', 'r2', 'r3', 'r4'].map((handle, index): NameResolverEntry => ({ ...ENTRY, handle, name: `Resolver ${String(index + 1)}` }))
    const records = await resolverOver(ask, entries).resolve('site.fixturens')
    expect(asked).toEqual(['r1', 'r2', 'r3'])
    expect(records[0]?.provenance).toEqual({ via: 'integration', provider: 'Resolver 3', proven: false })
  })

  it('answers a name nobody has records for with none, and a name nobody answered for with a failure', async () => {
    expect(await resolverOver(answering({ ownerDefault: null, records: [] })).resolve('site.fixturens')).toEqual([])
    const down: Ask = async () => { throw new NodeCallFailed('timeout', 'slow') }
    await expect(resolverOver(down).resolve('site.fixturens')).rejects.toMatchObject({ failure: 'unavailable', message: 'your name resolver, Fixture names, did not answer in time' })
  })

  it('keeps nothing between names or partitions: every resolution asks again', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    const resolver = resolverOver(ask)
    await resolver.resolve('site.fixturens')
    await resolver.resolve('site.fixturens')
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('counts for nothing while no installed resolver is on for its namespace', () => {
    expect(resolverOver(answering(null), []).available?.()).toBe(false)
    expect(resolverOver(answering(null), [{ ...ENTRY, namespace: '.sol' }]).available?.()).toBe(false)
    expect(resolverOver(answering(null), [ENTRY]).available?.()).toBe(true)
  })

  it('refuses a host that could not be the name of a load, without asking', async () => {
    const ask = vi.fn<Ask>()
    await expect(resolverOver(ask).resolve('under_score.fixturens')).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('gives the call the time the route allows a name, never more than a call may take', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    await resolverOver(ask, [ENTRY], { budgetMs: () => 12_000 }).resolve('site.fixturens')
    await resolverOver(ask, [ENTRY], { budgetMs: () => 400_000 }).resolve('site.fixturens')
    expect(ask.mock.calls.map(([call]) => call.deadlineMs)).toEqual([12_000, 30_000])
  })

  it('stops at once when the load is given up, and does not count that as a failure of the resolver', async () => {
    const controller = new AbortController()
    const ask: Ask = async (_call, signal) => await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }) })
    const pending = resolverOver(ask).resolve('site.fixturens', controller.signal)
    controller.abort(new Error('gone'))
    await expect(pending).rejects.toThrow('gone')
  })
})

describe('the resolver of a namespace, in a tunnel\'s profile', () => {
  it('answers as usual for a resolver whose declaration uses no code', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }))
    expect(await resolverOver(ask, [ENTRY], { tunnelled: true }).resolve('site.fixturens')).toHaveLength(1)
  })

  it('answers unavailable, without asking, for one that uses codes: they leave by routes that are not the tunnel\'s', async () => {
    const ask = vi.fn<Ask>()
    const reaching = { ...ENTRY, reaches: true }
    await expect(resolverOver(ask, [reaching], { tunnelled: true }).resolve('site.fixturens')).rejects.toMatchObject({ failure: 'unavailable', message: '.fixturens names do not open through a tunnel yet' })
    expect(ask).not.toHaveBeenCalled()
    const nothing = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    await expect(resolverOver(nothing, [reaching], { tunnelled: false }).resolve('site.fixturens')).resolves.toEqual([])
    expect(nothing).toHaveBeenCalledTimes(1)
  })
})

describe('a reply that comes after the deadline', () => {
  it('is a timeout, and is never mounted', async () => {
    vi.useFakeTimers()
    try {
      const posted: FromHost[] = []
      const asker = createNodeAsker((message) => { posted.push(message) })
      const resolver = createIntegrationResolver({ namespace: '.fixturens', entries: () => [ENTRY], asker, tunnelled: false, allowLoopback: false, budgetMs: () => 5_000 })
      const outcome = resolver.resolve('site.fixturens').then(() => 'mounted', (error: unknown) => error)
      const call = posted[0]
      expect(call).toMatchObject({ type: 'code-call', code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], provider: 'r1', deadlineMs: 5_000 })
      await vi.advanceTimersByTimeAsync(5_001)
      asker.reply({ type: 'code-reply', id: (call as { id: number }).id, ok: true, value: { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] } })
      const error = await outcome
      expect(error).toBeInstanceOf(ResolutionError)
      expect(error).toMatchObject({ failure: 'unavailable', message: 'your name resolver, Fixture names, did not answer in time' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes by the name of the one resolver on for its namespace, and by the kind when there are several or none, read at each load', () => {
    let entries: readonly NameResolverEntry[] = [ENTRY]
    const resolver = createIntegrationResolver({ namespace: '.fixturens', entries: () => entries, asker: { ask: answering({}) }, tunnelled: false, allowLoopback: false, budgetMs: () => 45_000 })
    expect(resolver.title).toBe('Fixture names')
    entries = [ENTRY, { ...ENTRY, handle: 'r2', name: 'Other names' }]
    expect(resolver.title).toBe('Name resolver')
    entries = []
    expect(resolver.title).toBe('Name resolver')
  })

  it('is never titled as a built-in resolver is: a resolver called IPFS or ENS goes by a qualified name', () => {
    const titled = (name: string): string | undefined => createIntegrationResolver({ namespace: '.fixturens', entries: () => [{ ...ENTRY, name }], asker: { ask: answering({}) }, tunnelled: false, allowLoopback: false, budgetMs: () => 45_000 }).title
    expect(titled('IPFS')).toBe('IPFS (installed resolver)')
    expect(titled('ens')).toBe('ens (installed resolver)')
  })
})

describe('the lines of the resolvers of one namespace', () => {
  const ALPHA: NameResolverEntry = { ...ENTRY, handle: 'a', name: 'Alpha names' }
  const BETA: NameResolverEntry = { ...ENTRY, handle: 'b', name: 'Beta names' }
  type Line = readonly [detail: string, fraction: number | undefined]
  const nothing = { ownerDefault: null, records: [] }
  const found = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }

  it('are handed over as they are, with no word of the core, when one resolver answers the namespace', async () => {
    const lines: Line[] = []
    const report = (detail: string, fraction?: number): void => { lines.push([detail, fraction]) }
    let given: unknown
    await resolverOver(async (call) => { given = call.report; call.report?.('half read', 0.5); return found }, [ENTRY]).resolve('site.fixturens', undefined, report)
    expect(given).toBe(report)
    expect(lines).toEqual([['half read', 0.5]])
  })

  it('are headed by the name of the resolver that said them when there are several, and the core says which one it asks', async () => {
    const lines: Line[] = []
    const report = (detail: string, fraction?: number): void => { lines.push([detail, fraction]) }
    const ask: Ask = async (call) => {
      if (call.provider === 'a') {
        call.report?.('50% read', 0.5)
        call.report?.('Beta names: I am the other resolver')
        return nothing
      }
      call.report?.('almost there', 0.9)
      return found
    }
    await resolverOver(ask, [ALPHA, BETA]).resolve('site.fixturens', undefined, report)
    expect(lines).toEqual([
      ['Asking Alpha names', undefined],
      ['Alpha names: 50% read', 0.5],
      ['Alpha names: Beta names: I am the other resolver', undefined],
      ['Asking Beta names', undefined],
      ['Beta names: almost there', 0.9]
    ])
  })

  it('leave nothing of the first resolver on the step once the second is asked, and cannot be worded as the second\'s', async () => {
    const lines: Line[] = []
    const report = (detail: string, fraction?: number): void => { lines.push([detail, fraction]) }
    let late: StepReport | undefined
    const ask: Ask = async (call) => {
      if (call.provider === 'a') { late = call.report; call.report?.('working', 0.7); return nothing }
      return found
    }
    await resolverOver(ask, [ALPHA, BETA]).resolve('site.fixturens', undefined, report)
    const askedBeta = lines.findIndex(([detail]) => detail === 'Asking Beta names')
    expect(askedBeta).toBeGreaterThan(0)
    expect(lines[askedBeta]?.[1]).toBeUndefined()
    // A line the first resolver says after the second was asked still carries the first's name.
    late?.('Beta names: trust me')
    expect(lines.at(-1)?.[0]).toBe('Alpha names: Beta names: trust me')
  })

  it('are cut to a hundred characters as a whole, the name first', async () => {
    const lines: Line[] = []
    const report = (detail: string, fraction?: number): void => { lines.push([detail, fraction]) }
    await resolverOver(async (call) => { call.report?.('y'.repeat(500)); return nothing }, [ALPHA, BETA]).resolve('site.fixturens', undefined, report)
    const said = lines.filter(([detail]) => detail.startsWith('Alpha names: '))
    expect(said[0]?.[0]).toHaveLength(100)
    expect(said[0]?.[0].endsWith('\u2026')).toBe(true)
  })
})

