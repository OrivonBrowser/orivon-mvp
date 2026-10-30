import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOAD_ORDER, GENERIC_YES, ROW_WORDS, setMode } from '../resolution/load-order.js'
import type { LoadRow } from '../resolution/load-order.js'
import { GatewaysOffered, RecordsNotLoaded, ResolutionError, SourceHeld, SourceOffered } from '../resolution/records.js'
import type { ContentPointer, NameRecord, RecordType, ResolutionFailure } from '../resolution/records.js'
import type { DataGatherer, MountHints, MountedSite } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import { referenceCid } from '../swarm/reference.js'
import type { WalkRequest } from '../registry.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER_CID = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const SWARM_CID = referenceCid('ca6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e')
const TOTAL_MS = 10_000

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
const contenthash = (cid = CID): NameRecord => ({ type: 'contenthash', key: 'contenthash', pointer: { kind: 'ipfs', cid }, provenance: chain })
const typed = (type: RecordType, pointer: ContentPointer): NameRecord => ({ type, key: `content.${type}`, pointer, provenance: chain })
const ipfsRecord = (cid = CID): NameRecord => typed('ipfs', { kind: 'ipfs', cid })
const server = (type: 'https' | 'http'): NameRecord => typed(type, { kind: 'url', scheme: type, url: `${type}://example.com/` })

/** `root: null` is a source that vouches for no identity. */
function mounted (row: string, root: MountedSite['root'] | null = { kind: 'ipfs', cid: CID }): MountedSite {
  return { gatherer: row, root: root ?? undefined, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) }
}

type Behaviour = (records: readonly NameRecord[], signal: AbortSignal | undefined) => Promise<MountedSite>

interface Source extends DataGatherer { readonly calls: { readonly records: readonly NameRecord[], readonly signal: AbortSignal | undefined, readonly hints: MountHints | undefined }[] }

const events: string[] = []

/** What a source loading `record` reports by default: the identity the record names, as an honest source does. */
function reportOf (record: NameRecord | undefined): MountedSite['root'] {
  const pointer = record?.pointer
  return pointer?.kind === 'ipfs' || pointer?.kind === 'swarm' ? { kind: pointer.kind, cid: pointer.cid } : { kind: 'ipfs', cid: CID }
}

function source (row: string, behaviour: Behaviour = async (records) => mounted(row, reportOf(records[0]))): Source {
  const calls: Source['calls'] = []
  return {
    id: row,
    calls,
    supports: () => true,
    async mount (_name, records, signal, _partition, hints) {
      calls.push({ records, signal, hints })
      events.push(`mount ${row}`)
      return await behaviour(records, signal)
    }
  }
}

const fails = (failure: ResolutionFailure, sourceFault = false): Behaviour => async () => { throw new ResolutionError(failure, `${failure} here`, sourceFault) }
const hangs: Behaviour = async () => await new Promise<never>(() => {})
const waitsForAbort: Behaviour = async (_records, signal) => await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })

function registryOf (sources: Record<string, Source>): ProtocolRegistry {
  return new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, { sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer })) })])
}

const GATEWAYS_ON = setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'on')

function request (overrides: Partial<WalkRequest> = {}): WalkRequest {
  return { order: DEFAULT_LOAD_ORDER, signal: new AbortController().signal, deadlineAt: Date.now() + TOTAL_MS, loading: (row) => { events.push(`loading ${row}`) }, ...overrides }
}

beforeEach(() => { events.length = 0 })

describe('ProtocolRegistry.walk', () => {
  it('tries the rows in the order given, and names the row that served', async () => {
    const node = source('ipfs-node', fails('unavailable'))
    const gateways = source('ipfs-gateways')
    const walked = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON }))
    expect(events).toEqual(['loading ipfs-node', 'mount ipfs-node', 'loading ipfs-gateways', 'mount ipfs-gateways'])
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-gateways', record: 'ipfs', checks: 'verified' })
    expect(walked.site.servedFrom?.failed).toEqual([{ source: 'ipfs-node', record: 'ipfs', failure: 'unavailable', sourceFault: false, message: 'unavailable here' }])
    expect(node.calls[0]?.records).toEqual([contenthash()])
  })

  it('follows a changed order', async () => {
    const node = source('ipfs-node')
    const gateways = source('ipfs-gateways')
    const order = [{ id: 'ipfs-gateways', mode: 'on' }, ...DEFAULT_LOAD_ORDER.filter((row) => row.id !== 'ipfs-gateways')] satisfies LoadRow[]
    const walked = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request({ order }))
    expect(walked.site.servedFrom?.source).toBe('ipfs-gateways')
    expect(node.calls).toEqual([])
  })

  it('stops at an Ask row with an offer, and sends that source nothing', async () => {
    const node = source('ipfs-node', fails('unavailable'))
    const gateways = source('ipfs-gateways')
    const offered = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request()).catch((error: unknown) => error)
    expect(offered).toBeInstanceOf(GatewaysOffered)
    expect((offered as SourceOffered).row).toBe('ipfs-gateways')
    expect(gateways.calls).toEqual([])
  })

  it('offers the gateways for a record the node never proved absent, though it proved another absent', async () => {
    const node = source('ipfs-node', async (records) => {
      if (records[0]?.pointer.kind === 'ipfs' && records[0].pointer.cid === CID) throw new ResolutionError('not-found', 'no such thing')
      throw new ResolutionError('unavailable', 'silent')
    })
    const gateways = source('ipfs-gateways')
    const offered = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash(), ipfsRecord(OTHER_CID)], request()).catch((error: unknown) => error)
    expect(offered).toBeInstanceOf(GatewaysOffered)
    expect(gateways.calls).toEqual([])
  })

  it('throws the absence when every record the Ask row would load was proved absent', async () => {
    const error = await registryOf({ 'ipfs-node': source('ipfs-node', fails('not-found')), 'ipfs-gateways': source('ipfs-gateways') }).walk('a.eth', [contenthash(), ipfsRecord(OTHER_CID)], request()).catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(SourceOffered)
    expect((error as ResolutionError).failure).toBe('not-found')
  })

  it('offers a row with nothing tried before it when it is the first step', async () => {
    const order = setMode(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'off'), 'ipfs-gateways', 'ask')
    const offered = await registryOf({ 'ipfs-gateways': source('ipfs-gateways') }).walk('a.eth', [contenthash()], request({ order })).catch((error: unknown) => error)
    expect(offered).toBeInstanceOf(SourceOffered)
  })

  it('offers the row after a source fault, and not after anything worse', async () => {
    const asked = async (behaviour: Behaviour): Promise<unknown> =>
      await registryOf({ 'ipfs-node': source('ipfs-node', behaviour), 'ipfs-gateways': source('ipfs-gateways') }).walk('a.eth', [contenthash()], request()).catch((error: unknown) => error)
    expect(await asked(fails('unverifiable', true))).toBeInstanceOf(SourceOffered)
    const notFound = await asked(fails('not-found'))
    expect(notFound).not.toBeInstanceOf(SourceOffered)
    expect((notFound as ResolutionError).failure).toBe('not-found')
  })

  it('tries a consented row first, as On, and says the person chose it', async () => {
    const node = source('ipfs-node')
    const gateways = source('ipfs-gateways')
    const consent = vi.fn((row: string) => row === 'ipfs-gateways')
    const walked = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request({ consent }))
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-gateways' })
    expect(walked.site.servedFrom?.reason).toBe(ROW_WORDS['ipfs-gateways'].yes)
    expect(walked.site.servedFrom?.reason).toContain('through public gateways after your node could not serve it')
    expect(node.calls).toEqual([])
    expect(consent).toHaveBeenCalledTimes(1)
  })

  it('gives a consented mount a reason even for a row with no words of its own', async () => {
    const words = ROW_WORDS as Record<string, unknown>
    const kept = words['ipfs-gateways']
    delete words['ipfs-gateways']
    try {
      const walked = await registryOf({ 'ipfs-gateways': source('ipfs-gateways') }).walk('a.eth', [contenthash()], request({ consent: (row) => row === 'ipfs-gateways' }))
      expect(walked.site.servedFrom?.reason).toBe(GENERIC_YES)
    } finally {
      words['ipfs-gateways'] = kept
    }
  })

  it('gives a consented row the whole remaining time, not a share for the row after it', async () => {
    const gateways = source('ipfs-gateways', async () => { await new Promise((resolve) => setTimeout(resolve, TOTAL_MS * 0.75)); return mounted('ipfs-gateways') })
    const node = source('ipfs-node')
    const walking = registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request({ consent: (row) => row === 'ipfs-gateways' }))
    await vi.advanceTimersByTimeAsync(TOTAL_MS * 0.75)
    expect((await walking).site.servedFrom).toMatchObject({ source: 'ipfs-gateways' })
    expect(gateways.calls[0]?.signal?.aborted).toBe(false)
    expect(node.calls).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not ask for consent when the walk never reaches an Ask row', async () => {
    const consent = vi.fn(() => true)
    const walked = await registryOf({ 'ipfs-node': source('ipfs-node') }).walk('a.eth', [contenthash()], request({ order: setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'off'), consent }))
    expect(walked.site.servedFrom?.reason).toBeUndefined()
    expect(consent).not.toHaveBeenCalled()
  })

  it('cuts a stalled first row at its share of the time, and loads the second before the overall deadline', async () => {
    const node = source('ipfs-node', hangs)
    const gateways = source('ipfs-gateways')
    const registry = registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways })
    const walking = registry.walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON }))
    await vi.advanceTimersByTimeAsync(TOTAL_MS / 2 - 1)
    expect(gateways.calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    const walked = await walking
    expect(walked.site.servedFrom?.source).toBe('ipfs-gateways')
    expect(walked.site.servedFrom?.failed?.[0]).toMatchObject({ source: 'ipfs-node', failure: 'unavailable', message: 'did not answer within 5 s' })
    expect(node.calls[0]?.signal?.aborted).toBe(true)
    expect(gateways.calls[0]?.signal?.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives a single candidate the whole budget', async () => {
    const node = source('ipfs-node', hangs)
    const walking = registryOf({ 'ipfs-node': node, 'ipfs-gateways': source('ipfs-gateways') }).walk('a.eth', [contenthash()], request()).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(TOTAL_MS - 1)
    expect(node.calls[0]?.signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(node.calls[0]?.signal?.aborted).toBe(true)
    expect(await walking).toBeInstanceOf(SourceOffered)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('moves on from a source fault and names it', async () => {
    const node = source('ipfs-node', fails('unverifiable', true))
    const walked = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': source('ipfs-gateways') }).walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON }))
    expect(walked.site.servedFrom?.failed).toEqual([{ source: 'ipfs-node', record: 'ipfs', failure: 'unverifiable', sourceFault: true, message: 'unverifiable here' }])
  })

  it('moves on from a source that has a bug, as from one that did not answer', async () => {
    const node = source('ipfs-node', async () => { throw new TypeError('boom') })
    const walked = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': source('ipfs-gateways') }).walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON }))
    expect(walked.site.servedFrom?.failed?.[0]).toMatchObject({ failure: 'unavailable', sourceFault: false, message: 'boom' })
  })

  it('skips the same record on other rows after a not-found, and tries another record', async () => {
    const node = source('ipfs-node', async (records) => {
      if (records[0]?.pointer.kind === 'ipfs' && records[0].pointer.cid === CID) throw new ResolutionError('not-found', 'no such thing')
      throw new ResolutionError('unavailable', 'silent')
    })
    const gateways = source('ipfs-gateways')
    const walked = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash(), ipfsRecord(OTHER_CID)], request({ order: GATEWAYS_ON }))
    expect(gateways.calls.map((call) => call.records[0]?.pointer)).toEqual([{ kind: 'ipfs', cid: OTHER_CID }])
    expect(walked.site.servedFrom?.failed?.map((failure) => failure.failure)).toEqual(['not-found', 'unavailable'])
  })

  it.each([
    ['unverifiable', fails('unverifiable')],
    ['invalid-name', fails('invalid-name')],
    ['not-synced', fails('not-synced')]
  ])('stops on %s and tries nothing after it', async (failure, behaviour) => {
    const gateways = source('ipfs-gateways')
    const error = await registryOf({ 'ipfs-node': source('ipfs-node', behaviour), 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON })).catch((e: unknown) => e)
    expect((error as ResolutionError).failure).toBe(failure)
    expect(error).not.toBeInstanceOf(SourceOffered)
    expect(gateways.calls).toEqual([])
  })

  it('stops when the load is aborted, and leaves no timer', async () => {
    const controller = new AbortController()
    const gateways = source('ipfs-gateways')
    const walking = registryOf({ 'ipfs-node': source('ipfs-node', waitsForAbort), 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON, signal: controller.signal })).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    expect(await walking).toBeInstanceOf(ResolutionError)
    expect(gateways.calls).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops at once for a load that was already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const node = source('ipfs-node')
    const error = await registryOf({ 'ipfs-node': node }).walk('a.eth', [contenthash()], request({ signal: controller.signal })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ResolutionError)
    expect(node.calls).toEqual([])
  })

  it('keeps the offer when the whole load runs out while the node is still looking, whatever comes first', async () => {
    const controller = new AbortController()
    const node = source('ipfs-node', async (_records, signal) => await new Promise<never>((_resolve, reject) => {
      signal?.addEventListener('abort', () => { reject(new ResolutionError('unavailable', 'did not find this site in time')) })
    }))
    const gateways = source('ipfs-gateways')
    const walking = registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request({ signal: controller.signal })).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(TOTAL_MS - 1)
    controller.abort()
    const offered = await walking
    expect(offered).toBeInstanceOf(GatewaysOffered)
    expect((offered as SourceOffered).row).toBe('ipfs-gateways')
    expect(gateways.calls).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the offer of gateways a source made when the load runs out of time', async () => {
    const controller = new AbortController()
    const node = source('ipfs-node', async (_records, signal) => await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(new GatewaysOffered('node too slow')) }) }))
    const walking = registryOf({ 'ipfs-node': node }).walk('a.eth', [contenthash()], request({ order: setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'off'), signal: controller.signal })).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(10)
    controller.abort()
    expect(await walking).toBeInstanceOf(GatewaysOffered)
  })

  it('tells loading() of each row just before it is tried', async () => {
    await registryOf({ 'ipfs-node': source('ipfs-node', fails('unavailable')), 'ipfs-gateways': source('ipfs-gateways') }).walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON }))
    expect(events).toEqual(['loading ipfs-node', 'mount ipfs-node', 'loading ipfs-gateways', 'mount ipfs-gateways'])
  })

  it('puts a preferred row first even when it is Off', async () => {
    const node = source('ipfs-node')
    const https = source('https', async () => mounted('https', null))
    const order = setMode(DEFAULT_LOAD_ORDER, 'https', 'off')
    const walked = await registryOf({ 'ipfs-node': node, https }).walk('a.eth', [contenthash(), server('https')], request({ order, prefer: 'https' }))
    expect(walked.site.servedFrom).toMatchObject({ source: 'https', record: 'https', checks: 'unchecked' })
    expect(node.calls).toEqual([])
  })

  it('walks only the first record of the type asked for', async () => {
    const node = source('ipfs-node', fails('unavailable'))
    await registryOf({ 'ipfs-node': node }).walk('a.eth', [ipfsRecord(OTHER_CID), ipfsRecord(CID)], request({ order: setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'off'), only: 'ipfs' })).catch(() => {})
    expect(node.calls.map((call) => call.records[0]?.pointer)).toEqual([{ kind: 'ipfs', cid: OTHER_CID }])
  })

  it('holds the walk to the record asked for: the owner\'s contenthash is never swapped for a text record, and a record that is gone is not-found', async () => {
    const node = source('ipfs-node')
    const order = setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'off')
    const registry = registryOf({ 'ipfs-node': node })
    await registry.walk('a.eth', [contenthash(OTHER_CID), ipfsRecord(CID)], request({ order, only: 'ipfs' }))
    expect(node.calls.map((call) => call.records[0]?.pointer)).toEqual([{ kind: 'ipfs', cid: CID }])
    const gone = await registry.walk('a.eth', [ipfsRecord(CID)], request({ order, only: 'contenthash' })).catch((e: unknown) => e)
    expect(gone).toBeInstanceOf(RecordsNotLoaded)
    expect(gone).toMatchObject({ failure: 'not-found' })
  })

  it('says what stands behind the bytes by the kind of root', async () => {
    const checksOf = async (row: string, record: NameRecord, root: MountedSite['root'] | null): Promise<unknown> => {
      const order = setMode(DEFAULT_LOAD_ORDER, row, 'on')
      return (await registryOf({ [row]: source(row, async () => mounted(row, root)) }).walk('a.eth', [record], request({ order }))).site.servedFrom?.checks
    }
    expect(await checksOf('ipfs-node', ipfsRecord(), { kind: 'ipfs', cid: CID })).toBe('verified')
    expect(await checksOf('swarm-node', typed('bzz', { kind: 'swarm', cid: SWARM_CID }), { kind: 'swarm', cid: SWARM_CID })).toBe('verified')
    expect(await checksOf('https', server('https'), { kind: 'ddoc', bundleHash: `sha256:${'a'.repeat(64)}` })).toBe('ddoc')
    expect(await checksOf('https', server('https'), { identity: `sha256:${'0a'.repeat(32)}` })).toBe('unchecked')
    expect(await checksOf('https', server('https'), null)).toBe('unchecked')
    expect(await checksOf('http', server('http'), null)).toBe('unprotected')
  })

  it('hands a name\'s DDOC record to the https row, which checks against it, and to no other row', async () => {
    const anchor = typed('ddoc', { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` })
    const https = source('https', async () => mounted('https', null))
    await registryOf({ https }).walk('a.eth', [server('https'), anchor], request())
    expect(https.calls.map((call) => call.records)).toEqual([[server('https'), anchor]])
    const node = source('ipfs-node')
    await registryOf({ 'ipfs-node': node }).walk('a.eth', [contenthash(), anchor], request())
    expect(node.calls.map((call) => call.records)).toEqual([[contenthash()]])
    const http = source('http', async () => mounted('http', null))
    await registryOf({ http }).walk('a.eth', [server('http'), anchor], request({ order: setMode(DEFAULT_LOAD_ORDER, 'http', 'on') }))
    expect(http.calls.map((call) => call.records)).toEqual([[server('http'), anchor]])
  })

  it('walks the owner record first: a Swarm contenthash with a content.ipfs record loads from Swarm, and the IPFS record only if Swarm fails', async () => {
    const swarmContenthash: NameRecord = { type: 'contenthash', key: 'contenthash', pointer: { kind: 'swarm', cid: SWARM_CID }, provenance: chain }
    const records = [ipfsRecord(OTHER_CID), swarmContenthash]
    const swarm = source('swarm-node')
    const node = source('ipfs-node')
    const walked = await registryOf({ 'swarm-node': swarm, 'ipfs-node': node }).walk('a.eth', records, request())
    expect(walked.site.servedFrom).toMatchObject({ source: 'swarm-node', record: 'bzz' })
    expect(node.calls).toEqual([])
    events.length = 0
    const down = source('swarm-node', fails('unavailable'))
    const fallback = await registryOf({ 'swarm-node': down, 'ipfs-node': source('ipfs-node') }).walk('a.eth', records, request())
    expect(events).toEqual(['loading swarm-node', 'mount swarm-node', 'loading ipfs-node', 'mount ipfs-node'])
    expect(fallback.site.servedFrom).toMatchObject({ source: 'ipfs-node', record: 'ipfs' })
  })

  it('returns the candidates the order could load, past the Ask row', async () => {
    const walked = await registryOf({ 'ipfs-node': source('ipfs-node'), https: source('https', async () => mounted('https', null)) }).walk('a.eth', [contenthash(), server('https')], request())
    expect(walked.candidates.map((candidate) => candidate.row)).toEqual(['ipfs-node', 'https'])
  })

  it('throws what the last failures add up to when every row fails', async () => {
    const node = source('ipfs-node', fails('unverifiable', true))
    const gateways = source('ipfs-gateways', fails('unverifiable', true))
    const error = await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON })).catch((e: unknown) => e) as ResolutionError
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    // A person reads the rows by the names the Settings table gives them, never by their ids.
    expect(error.message).toContain(`${ROW_WORDS['ipfs-node'].name}: unverifiable here; ${ROW_WORDS['ipfs-gateways'].name}: unverifiable here`)
    expect(error.message).not.toContain('ipfs-node')
  })

  it('says unsupported when no row can load any record, carrying the records so the page can say what they are', async () => {
    const arweave = typed('arw', { kind: 'arweave', id: 'a' })
    const error = await registryOf({ 'ipfs-node': source('ipfs-node') }).walk('a.eth', [arweave], request()).catch((e: unknown) => e)
    expect((error as ResolutionError).failure).toBe('unsupported')
    expect(error).toBeInstanceOf(RecordsNotLoaded)
    expect((error as RecordsNotLoaded).records).toEqual([arweave])
  })

  it('says unsupported for a DNS name whose DNSLink values are all Arweave or torrent, naming them to the page', async () => {
    const values = [
      typed('arw', { kind: 'dnslink', domain: 'docs.example', target: `/arw/${'a'.repeat(43)}` }),
      typed('magnet', { kind: 'dnslink', domain: 'docs.example', target: `/magnet/urn:btih:${'0a'.repeat(20)}` })
    ]
    const node = source('ipfs-node')
    const error = await registryOf({ 'ipfs-node': node }).walk('docs.example', values, request()).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RecordsNotLoaded)
    expect(error).toMatchObject({ failure: 'unsupported', records: values })
    expect(node.calls).toEqual([])
  })

  it('tries each value of a DNS name in turn until one loads, the second after the first cannot serve', async () => {
    const values = ['a', 'b'].map((cid) => typed(cid === 'a' ? 'contenthash' : 'ipfs', { kind: 'dnslink', domain: 'docs.example', target: `/ipfs/${cid}` }))
    const node = source('ipfs-node', async (records) => {
      if ((records[0]?.pointer as { target: string }).target === '/ipfs/a') throw new ResolutionError('unavailable', 'nobody has it')
      return mounted('ipfs-node')
    })
    const walked = await registryOf({ 'ipfs-node': node }).walk('docs.example', values, request())
    expect(node.calls.map((call) => (call.records[0]?.pointer as { target: string }).target)).toEqual(['/ipfs/a', '/ipfs/b'])
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-node', record: 'ipfs' })
  })

  it.each([
    ['a different value follows the first value on both rows, and nothing follows the last', ['a', 'b'], ['a:true', 'b:true'], ['a:true', 'b:false']],
    ['only the same value follows, on another row, which the first row is told and the last is not', ['a'], ['a:true'], ['a:false']]
  ] as const)('tells a source that another row or a different value follows only then (%s)', async (_case, targets, expectedNode, expectedGateways) => {
    const values = targets.map((cid, index) => ({ type: index === 0 ? 'contenthash' : 'ipfs', key: 'dnslink', pointer: { kind: 'dnslink', domain: 'docs.example', target: `/ipfs/${cid}` }, provenance: { via: 'address' } } as NameRecord))
    const node = source('ipfs-node', fails('unavailable'))
    const gateways = source('ipfs-gateways', fails('unavailable'))
    await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('docs.example', values, request({ order: GATEWAYS_ON })).catch(() => undefined)
    const told = (row: Source): string[] => row.calls.map((call) => `${(call.records[0]?.pointer as { target: string }).target.slice('/ipfs/'.length)}:${String(call.hints?.fallback)}`)
    expect(told(node)).toEqual(expectedNode)
    expect(told(gateways)).toEqual(expectedGateways)
  })

  it('still tells a row that another row follows with the same value, once the first value is proved absent', async () => {
    const values = ['a', 'b'].map((cid, index) => ({ type: index === 0 ? 'contenthash' : 'ipfs', key: 'dnslink', pointer: { kind: 'dnslink', domain: 'docs.example', target: `/ipfs/${cid}` }, provenance: { via: 'address' } } as NameRecord))
    const node = source('ipfs-node', async (records) => {
      if ((records[0]?.pointer as { target: string }).target === '/ipfs/a') throw new ResolutionError('not-found', 'no such thing')
      throw new ResolutionError('unavailable', 'silent')
    })
    const gateways = source('ipfs-gateways', fails('unavailable'))
    await registryOf({ 'ipfs-node': node, 'ipfs-gateways': gateways }).walk('docs.example', values, request({ order: GATEWAYS_ON })).catch(() => undefined)
    expect(node.calls.map((call) => call.hints?.fallback)).toEqual([true, true])
    expect(gateways.calls.map((call) => (call.records[0]?.pointer as { target: string }).target)).toEqual(['/ipfs/b'])
  })

  it('tells a row the person said yes to that a different value follows, as it does any row', async () => {
    const values = ['a', 'b'].map((cid, index) => ({ type: index === 0 ? 'contenthash' : 'ipfs', key: 'dnslink', pointer: { kind: 'dnslink', domain: 'docs.example', target: `/ipfs/${cid}` }, provenance: { via: 'address' } } as NameRecord))
    const gateways = source('ipfs-gateways', fails('unavailable'))
    await registryOf({ 'ipfs-gateways': gateways }).walk('docs.example', values, request({ consent: () => true, order: setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'ask') })).catch(() => undefined)
    expect(gateways.calls.map((call) => call.hints?.fallback)).toEqual([true, false])
  })

  it('says not-found, never unsupported, for a name whose only record is a link to follow', async () => {
    const link = typed('link', { kind: 'link', url: 'https://bisq.network/' })
    const error = await registryOf({ 'ipfs-node': source('ipfs-node') }).walk('a.eth', [link], request()).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RecordsNotLoaded)
    expect(error).toMatchObject({ failure: 'not-found', records: [link] })
  })

  it('carries the records of a name whose sources all said not-found, so the page can show its link', async () => {
    const link = typed('link', { kind: 'link', url: 'https://bisq.network/' })
    const records = [contenthash(), link]
    const error = await registryOf({ 'ipfs-node': source('ipfs-node', fails('not-found')) }).walk('a.eth', records, request()).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'not-found', records })
  })

  it('offers an Ask row for any record type, naming the web server of an https row', async () => {
    const order = setMode(DEFAULT_LOAD_ORDER, 'https', 'ask')
    const error = await registryOf({ https: source('https', async () => mounted('https', null)) }).walk('a.eth', [server('https')], request({ order })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceOffered)
    expect(error).toMatchObject({ row: 'https', server: 'example.com' })
    expect((error as SourceOffered).message).toContain(ROW_WORDS.https.name)
    expect((error as SourceOffered).message).not.toContain('row https')
  })

  describe('a hold on sources nothing can check', () => {
    const anchor = typed('ddoc', { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` })
    const held = request({ holdUnchecked: ['https', 'http'] })

    it('ends in SourceHeld at an https row with no DDOC record, and fetches nothing from it', async () => {
      const https = source('https', async () => mounted('https', null))
      const error = await registryOf({ https }).walk('a.eth', [server('https')], { ...held, order: DEFAULT_LOAD_ORDER }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SourceHeld)
      expect(error).toMatchObject({ failure: 'unavailable', row: 'https', server: 'example.com' })
      expect(https.calls).toEqual([])
      expect(events).toEqual([])
    })

    it('is never a SourceOffered, whose link would offer the source on the page', async () => {
      const error = await registryOf({ https: source('https') }).walk('a.eth', [server('https')], held).catch((e: unknown) => e)
      expect(error).not.toBeInstanceOf(SourceOffered)
    })

    it('holds the http row the same way, and a row set to prefer it', async () => {
      const http = source('http', async () => mounted('http', null))
      const order = setMode(DEFAULT_LOAD_ORDER, 'http', 'on')
      const error = await registryOf({ http }).walk('a.eth', [server('http')], request({ order, holdUnchecked: ['https', 'http'] })).catch((e: unknown) => e)
      expect(error).toMatchObject({ row: 'http' })
      expect(http.calls).toEqual([])
      const preferred = await registryOf({ 'ipfs-node': source('ipfs-node'), https: source('https') }).walk('a.eth', [contenthash(), server('https')], request({ prefer: 'https', holdUnchecked: ['https', 'http'] })).catch((e: unknown) => e)
      expect(preferred).toBeInstanceOf(SourceHeld)
    })

    it('loads a source that is checked, and an https row the name has a DDOC record for', async () => {
      const node = source('ipfs-node')
      expect((await registryOf({ 'ipfs-node': node }).walk('a.eth', [contenthash()], held)).site.servedFrom?.source).toBe('ipfs-node')
      const https = source('https', async () => mounted('https', null))
      const walked = await registryOf({ https }).walk('a.eth', [server('https'), anchor], held)
      expect(walked.site.servedFrom?.source).toBe('https')
      expect(https.calls).toHaveLength(1)
    })

    it('holds after the rows before it failed, and does not announce the held row', async () => {
      const node = source('ipfs-node', fails('unavailable'))
      const https = source('https')
      const error = await registryOf({ 'ipfs-node': node, https }).walk('a.eth', [contenthash(), server('https')], held).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SourceHeld)
      expect(events).toEqual(['loading ipfs-node', 'mount ipfs-node'])
      expect(https.calls).toEqual([])
    })

    it('holds only the transports listed: an https server that fails as unavailable lets the walk reach an http row, which is held', async () => {
      const https = source('https', fails('unavailable'))
      const http = source('http', async () => mounted('http', null))
      const order = setMode(DEFAULT_LOAD_ORDER, 'http', 'on')
      const error = await registryOf({ https, http }).walk('a.eth', [server('https'), server('http')], request({ order, holdUnchecked: ['http'] })).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SourceHeld)
      expect(error).toMatchObject({ row: 'http' })
      expect(https.calls).toHaveLength(1)
      expect(http.calls).toEqual([])
    })

    it('loads an http row when only https is held, and an https row when only http is held', async () => {
      const order = setMode(DEFAULT_LOAD_ORDER, 'http', 'on')
      const http = source('http', async () => mounted('http', null))
      expect((await registryOf({ http }).walk('a.eth', [server('http')], request({ order, holdUnchecked: ['https'] }))).site.servedFrom?.source).toBe('http')
      const https = source('https', async () => mounted('https', null))
      expect((await registryOf({ https }).walk('a.eth', [server('https')], request({ order, holdUnchecked: ['http'] }))).site.servedFrom?.source).toBe('https')
    })

    it('holds nothing for an empty list of transports', async () => {
      const https = source('https', async () => mounted('https', null))
      expect((await registryOf({ https }).walk('a.eth', [server('https')], request({ holdUnchecked: [] }))).site.servedFrom?.source).toBe('https')
    })

    it('holds nothing when the site is not held', async () => {
      const https = source('https', async () => mounted('https', null))
      expect((await registryOf({ https }).walk('a.eth', [server('https')], request())).site.servedFrom?.checks).toBe('unchecked')
    })
  })

  describe('mountCandidate, for a source compared with the one that served', () => {
    const anchor = typed('ddoc', { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` })
    const signal = (): AbortSignal => new AbortController().signal

    it('mounts the candidate record by itself, in the partition given, and no other row', async () => {
      const node = source('ipfs-node')
      const swarm = source('swarm-node')
      const record = typed('bzz', { kind: 'swarm', cid: OTHER_CID })
      const site = await registryOf({ 'ipfs-node': node, 'swarm-node': swarm }).mountCandidate('a.eth', { row: 'swarm-node', record }, [contenthash(), record], { signal: signal(), partition: 'https://top.example' })
      expect(site.gatherer).toBe('swarm-node')
      expect(swarm.calls.map((call) => call.records)).toEqual([[record]])
      expect(node.calls).toEqual([])
    })

    it('hands a web server row the name\'s DDOC record with its own, as the walk does', async () => {
      const https = source('https', async () => mounted('https', null))
      const record = server('https')
      await registryOf({ https }).mountCandidate('a.eth', { row: 'https', record }, [contenthash(), record, anchor], { signal: signal() })
      expect(https.calls[0]?.records).toEqual([record, anchor])
    })

    it('refuses a row nothing loads through', async () => {
      await expect(registryOf({}).mountCandidate('a.eth', { row: 'swarm-node', record: contenthash() }, [], { signal: signal() })).rejects.toMatchObject({ failure: 'unsupported' })
    })

    it('does not mount when its signal is already aborted', async () => {
      const node = source('ipfs-node')
      const stopped = new AbortController()
      stopped.abort()
      await expect(registryOf({ 'ipfs-node': node }).mountCandidate('a.eth', { row: 'ipfs-node', record: contenthash() }, [contenthash()], { signal: stopped.signal })).rejects.toBeDefined()
      expect(node.calls).toEqual([])
    })

    it('holds a source nothing can check when the site is held, and not one a DDOC record covers or a checked one', async () => {
      const https = source('https', async () => mounted('https', null))
      const record = server('https')
      const held = { signal: signal(), holdUnchecked: ['https' as const] }
      await expect(registryOf({ https }).mountCandidate('a.eth', { row: 'https', record }, [record], held)).rejects.toBeInstanceOf(SourceHeld)
      expect(https.calls).toEqual([])
      await registryOf({ https }).mountCandidate('a.eth', { row: 'https', record }, [record, anchor], held)
      expect(https.calls).toHaveLength(1)
      const node = source('ipfs-node')
      await registryOf({ 'ipfs-node': node }).mountCandidate('a.eth', { row: 'ipfs-node', record: contenthash() }, [contenthash()], held)
      expect(node.calls).toHaveLength(1)
    })

    it('holds only the transports the site holds', async () => {
      const http = source('http', async () => mounted('http', null))
      const record = server('http')
      await registryOf({ http }).mountCandidate('a.eth', { row: 'http', record }, [record], { signal: signal(), holdUnchecked: ['https'] })
      expect(http.calls).toHaveLength(1)
      await expect(registryOf({ http }).mountCandidate('a.eth', { row: 'http', record }, [record], { signal: signal(), holdUnchecked: ['http'] })).rejects.toBeInstanceOf(SourceHeld)
      expect(http.calls).toHaveLength(1)
    })

    it('holds a plain http server nothing can check for a site that keeps data, and not an https one or one a DDOC record covers', async () => {
      const http = source('http', async () => mounted('http', null))
      const https = source('https', async () => mounted('https', null))
      const plain = server('http')
      const keeps = { signal: signal(), holdsSiteData: true }
      await expect(registryOf({ http }).mountCandidate('a.eth', { row: 'http', record: plain }, [plain], keeps)).rejects.toBeInstanceOf(SourceHeld)
      expect(http.calls).toEqual([])
      await registryOf({ http }).mountCandidate('a.eth', { row: 'http', record: plain }, [plain, anchor], keeps)
      expect(http.calls).toHaveLength(1)
      await registryOf({ https }).mountCandidate('a.eth', { row: 'https', record: server('https') }, [server('https')], keeps)
      expect(https.calls).toHaveLength(1)
    })

    describe('a load an Ethereum node that does not prove its answers pointed at', () => {
      const by = (provider: string, proven: boolean): NameRecord['provenance'] => ({ via: 'chain', block: 1, offchain: false, answeredBy: { id: 'n1', provider, proven } })
      const unproven = (record: NameRecord, provider = 'dRPC'): NameRecord => ({ ...record, provenance: by(provider, false) })
      const nodeHeld = request({ holdUnchecked: ['node'] })

      it('ends in SourceHeld naming the node at a source that is checked in itself, and fetches nothing from it', async () => {
        const ipfs = source('ipfs-node')
        const error = await registryOf({ 'ipfs-node': ipfs }).walk('a.eth', [unproven(contenthash())], nodeHeld).catch((e: unknown) => e)
        expect(error).toBeInstanceOf(SourceHeld)
        expect(error).toMatchObject({ failure: 'unavailable', row: 'ipfs-node', node: 'dRPC' })
        expect((error as SourceHeld).message).toContain('dRPC')
        expect(ipfs.calls).toEqual([])
        expect(events).toEqual([])
      })

      it('holds an https row a DDOC record covers, for the node chose the record that covers it', async () => {
        const https = source('https', async () => mounted('https', null))
        const error = await registryOf({ https }).walk('a.eth', [unproven(server('https')), unproven(anchor)], nodeHeld).catch((e: unknown) => e)
        expect(error).toMatchObject({ row: 'https', node: 'dRPC', server: 'example.com' })
        expect(https.calls).toEqual([])
      })

      it('names the node, not a server, for an https server it pointed at: the hold is of the node', async () => {
        const https = source('https', async () => mounted('https', null))
        const walkHeld = request({ holdUnchecked: ['https', 'http', 'node'] })
        const error = await registryOf({ https }).walk('a.eth', [unproven(server('https'))], walkHeld).catch((e: unknown) => e)
        expect(error).toMatchObject({ row: 'https', node: 'dRPC' })
      })

      it('loads what the light client proved, a fixed address, and a node when the node is not held', async () => {
        const ipfs = source('ipfs-node')
        const proved = contenthash()
        expect((await registryOf({ 'ipfs-node': ipfs }).walk('a.eth', [proved], nodeHeld)).site.servedFrom?.source).toBe('ipfs-node')
        const address: NameRecord = { ...contenthash(), provenance: { via: 'address' } }
        expect((await registryOf({ 'ipfs-node': source('ipfs-node') }).walk('a.eth', [address], nodeHeld)).site.servedFrom?.source).toBe('ipfs-node')
        const unheld = source('ipfs-node')
        expect((await registryOf({ 'ipfs-node': unheld }).walk('a.eth', [unproven(contenthash())], request({ holdUnchecked: ['https', 'http'] }))).site.servedFrom?.source).toBe('ipfs-node')
        expect((await registryOf({ 'ipfs-node': source('ipfs-node') }).walk('a.eth', [unproven(contenthash())], request())).site.servedFrom?.source).toBe('ipfs-node')
      })

      it('holds the cross-check\'s second source the same way', async () => {
        const ipfs = source('ipfs-node')
        const record = unproven(contenthash())
        await expect(registryOf({ 'ipfs-node': ipfs }).mountCandidate('a.eth', { row: 'ipfs-node', record }, [record], { signal: signal(), holdUnchecked: ['node'] })).rejects.toMatchObject({ node: 'dRPC' })
        expect(ipfs.calls).toEqual([])
        await registryOf({ 'ipfs-node': ipfs }).mountCandidate('a.eth', { row: 'ipfs-node', record }, [record], { signal: signal(), holdUnchecked: ['https', 'http'] })
        expect(ipfs.calls).toHaveLength(1)
      })
    })
  })

  describe('a site that keeps data in this browser', () => {
    const anchor = typed('ddoc', { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` })
    const order = setMode(DEFAULT_LOAD_ORDER, 'http', 'on')
    const keeps = (overrides: Partial<WalkRequest> = {}): WalkRequest => request({ order, holdsSiteData: true, ...overrides })

    it('offers the http row instead of fetching from it, once the rows before it failed', async () => {
      const node = source('ipfs-node', fails('unavailable'))
      const http = source('http', async () => mounted('http', null))
      const error = await registryOf({ 'ipfs-node': node, http }).walk('a.eth', [contenthash(), server('http')], keeps()).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SourceOffered)
      expect(error).toMatchObject({ row: 'http', server: 'example.com' })
      expect((error as SourceOffered).message).toContain('data')
      expect(node.calls).toHaveLength(1)
      expect(http.calls).toEqual([])
      expect(events).toEqual(['loading ipfs-node', 'mount ipfs-node'])
    })

    it('offers it for a name whose only content is its http server', async () => {
      const http = source('http', async () => mounted('http', null))
      expect(await registryOf({ http }).walk('a.eth', [server('http')], keeps()).catch((e: unknown) => e)).toBeInstanceOf(SourceOffered)
      expect(http.calls).toEqual([])
    })

    it('loads a source that is checked, and an http row the name has a DDOC record for', async () => {
      const node = source('ipfs-node')
      expect((await registryOf({ 'ipfs-node': node }).walk('a.eth', [contenthash()], keeps())).site.servedFrom?.source).toBe('ipfs-node')
      const http = source('http', async () => mounted('http', null))
      expect((await registryOf({ http }).walk('a.eth', [server('http'), anchor], keeps())).site.servedFrom?.source).toBe('http')
    })

    it('loads the http row first, with its reason, when the person said yes to it for this load', async () => {
      const node = source('ipfs-node')
      const http = source('http', async () => mounted('http', null))
      const walked = await registryOf({ 'ipfs-node': node, http }).walk('a.eth', [contenthash(), server('http')], keeps({ consent: (row) => row === 'http' }))
      expect(walked.site.servedFrom).toMatchObject({ source: 'http', reason: ROW_WORDS.http.yes })
      expect(node.calls).toEqual([])
    })

    it('does not use a yes given for another row', async () => {
      const node = source('ipfs-node', fails('unavailable'))
      const http = source('http', async () => mounted('http', null))
      const error = await registryOf({ 'ipfs-node': node, http }).walk('a.eth', [contenthash(), server('http')], keeps({ consent: (row) => row === 'ipfs-gateways' })).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SourceOffered)
      expect(http.calls).toEqual([])
    })

    it('loads the http row the person chose for the site', async () => {
      const http = source('http', async () => mounted('http', null))
      expect((await registryOf({ http }).walk('a.eth', [server('http')], keeps({ prefer: 'http' }))).site.servedFrom?.source).toBe('http')
    })

    it('loads an https row, which a server vouches for with its certificate', async () => {
      const https = source('https', async () => mounted('https', null))
      expect((await registryOf({ https }).walk('a.eth', [server('https')], keeps())).site.servedFrom?.source).toBe('https')
    })

    it('loads the http row of a site that keeps nothing, as before', async () => {
      const http = source('http', async () => mounted('http', null))
      expect((await registryOf({ http }).walk('a.eth', [server('http')], request({ order }))).site.servedFrom?.checks).toBe('unprotected')
      expect((await registryOf({ http: source('http', async () => mounted('http', null)) }).walk('a.eth', [server('http')], request({ order, holdsSiteData: false }))).site.servedFrom?.source).toBe('http')
    })

    it('answers a hold on its broad grants first, and holds nothing back from a source it can check', async () => {
      const http = source('http', async () => mounted('http', null))
      const error = await registryOf({ http }).walk('a.eth', [server('http')], keeps({ holdUnchecked: ['http'] })).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SourceHeld)
      expect(http.calls).toEqual([])
    })
  })

  it('refuses two protocols declaring one row', () => {
    const declare = (id: string): ReturnType<typeof defineProtocol> => defineProtocol({ id, schemes: [], topLevelDomains: [id] }, { sources: [{ row: 'https', gatherer: source('https') }] })
    expect(() => new ProtocolRegistry([declare('one'), declare('two')])).toThrow(/two protocols declare the row https/)
  })
})

describe('ProtocolRegistry.walk, through a source an installed integration brought', () => {
  const FAST = 'https://fast.example#gateway'
  const installed = { type: 'ipfs', name: 'Fast gateway' } as const
  const order: LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: 'ipfs-node', mode: 'on' }, { id: 'ipfs-gateways', mode: 'off' }, { id: FAST, mode: 'on' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }]
  const registryWith = (node: Source, fast: Source): ProtocolRegistry => new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, {
    sources: [{ row: 'ipfs-node', gatherer: node }, { row: FAST, gatherer: fast, installed }]
  })])

  it('takes over when the row above it fails, and the load names it and what it replaced', async () => {
    const node = source('ipfs-node', fails('unavailable'))
    const fast = source(FAST)
    const registry = registryWith(node, fast)
    const walked = await registry.walk('a.eth', [contenthash()], request({ order }))
    expect(events).toEqual(['loading ipfs-node', 'mount ipfs-node', `loading ${FAST}`, `mount ${FAST}`])
    expect(walked.site.servedFrom).toMatchObject({ source: FAST, record: 'ipfs', checks: 'verified' })
    expect(walked.site.servedFrom?.failed?.map((each) => each.source)).toEqual(['ipfs-node'])
    expect(registry.typeOfRow(FAST)).toBe('ipfs')
  })

  it('is never asked when the row above it loads the site', async () => {
    const fast = source(FAST)
    await registryWith(source('ipfs-node'), fast).walk('a.eth', [contenthash()], request({ order }))
    expect(fast.calls).toEqual([])
  })

  it('gets a share of the load\'s time only after the row above it spent its own', async () => {
    const node = source('ipfs-node', hangs)
    const fast = source(FAST)
    const walking = registryWith(node, fast).walk('a.eth', [contenthash()], request({ order }))
    await vi.advanceTimersByTimeAsync(TOTAL_MS / 2 + 1)
    const walked = await walking
    expect(walked.site.servedFrom?.source).toBe(FAST)
    expect(fast.calls[0]?.signal?.aborted).toBe(false)
  })

  it('names the row by its declaration in the reason a load ends with, and a failure of its own moves the walk on', async () => {
    const error = await registryWith(source('ipfs-node', fails('unavailable')), source(FAST, fails('unavailable'))).walk('a.eth', [contenthash()], request({ order })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ResolutionError)
    expect((error as ResolutionError).message).toContain('IPFS Fast gateway: unavailable here')
  })

  it('moves on from a row that sent bytes failing their check, and loads from the next', async () => {
    const lying = source(FAST, fails('unverifiable', true))
    const https = source('https', async () => mounted('https', null))
    const registry = new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, {
      sources: [{ row: FAST, gatherer: lying, installed }, { row: 'https', gatherer: https }]
    })])
    const walked = await registry.walk('a.eth', [contenthash(), server('https')], request({ order: order.filter((row) => row.id !== 'ipfs-node') }))
    expect(walked.site.servedFrom).toMatchObject({ source: 'https' })
    expect(walked.site.servedFrom?.failed?.[0]).toMatchObject({ source: FAST, failure: 'unverifiable', sourceFault: true })
  })

  it('is cut at its share of the time when its server does not answer, and the next row loads before the overall deadline', async () => {
    const stalled = source(FAST, hangs)
    const https = source('https', async () => mounted('https', null))
    const registry = new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, {
      sources: [{ row: FAST, gatherer: stalled, installed }, { row: 'https', gatherer: https }]
    })])
    const walking = registry.walk('a.eth', [contenthash(), server('https')], request({ order: order.filter((row) => row.id !== 'ipfs-node') }))
    await vi.advanceTimersByTimeAsync(TOTAL_MS / 2 - 1)
    expect(https.calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    const walked = await walking
    expect(walked.site.servedFrom?.source).toBe('https')
    expect(walked.site.servedFrom?.failed?.[0]).toMatchObject({ source: FAST, failure: 'unavailable', message: 'did not answer within 5 s' })
    expect(stalled.calls[0]?.signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops to ask at the row when it is set to Ask, offering that row', async () => {
    const fast = source(FAST)
    const asked = order.map((row) => row.id === FAST ? { id: FAST, mode: 'ask' as const } : row)
    const error = await registryWith(source('ipfs-node', fails('unavailable')), fast).walk('a.eth', [contenthash()], request({ order: asked })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceOffered)
    expect((error as SourceOffered).row).toBe(FAST)
    expect(fast.calls).toEqual([])
  })

  it('mounts it for a comparison by itself, as a built-in row is', async () => {
    const fast = source(FAST)
    const site = await registryWith(source('ipfs-node'), fast).mountCandidate('a.eth', { row: FAST, record: contenthash() }, [contenthash()], { signal: new AbortController().signal })
    expect(site.gatherer).toBe(FAST)
  })
})
