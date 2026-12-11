// The steps a load lists while ProtocolRegistry.resolve and walk run: one per resolver or (row, record) tried, opened and ended by the core.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rowNameOf, setMode } from '../resolution/load-order.js'
import { LoadProgress, NO_PROGRESS } from '../resolution/progress.js'
import type { StepHandle, StepReport } from '../resolution/progress.js'
import { ResolutionError, SourceHeld, SourceOffered } from '../resolution/records.js'
import type { ContentPointer, NameRecord, RecordType } from '../resolution/records.js'
import type { DataGatherer, MountHints, MountedSite, NameResolver, Namespace } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import type { WalkRequest } from '../registry.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID as IPFS_GATEWAYS, IPFS_INSTALLED_ROWS, NODE_ROW_ID as IPFS_NODE, asHashingIpfsRow } from '../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsContent } from '../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const TOTAL_MS = 10_000

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
const unprovenChain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'n1', provider: 'dRPC', proven: false } } as const
const contenthash = (provenance: NameRecord['provenance'] = chain): NameRecord => ({ type: 'contenthash', key: 'contenthash', pointer: ipfsContent(CID), provenance })
const typed = (type: RecordType, pointer: ContentPointer): NameRecord => ({ type, key: `content.${type}`, pointer, provenance: chain })
const server = (type: 'https' | 'http'): NameRecord => typed(type, { kind: 'url', scheme: type, url: `${type}://example.com/` })
const anchor = typed('ddoc', { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` })

/** `root: null` is a source that vouches for no identity. */
const mounted = (row: string, root: MountedSite['root'] | null = { identity: `cid:${CID}` }): MountedSite =>
  ({ gatherer: row, root: root ?? undefined, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) })

type Behaviour = (hints: MountHints | undefined, signal: AbortSignal | undefined) => Promise<MountedSite>
type Source = DataGatherer & { readonly hints: (MountHints | undefined)[] }

function source (row: string, behaviour: Behaviour = async () => mounted(row)): Source {
  const hints: Source['hints'] = []
  return { id: row, hints, supports: () => true, async mount (_name, _records, signal, _partition, given) { hints.push(given); return await behaviour(given, signal) } }
}

const fails = (failure: 'unavailable' | 'not-found' | 'unverifiable'): Behaviour => async () => { throw new ResolutionError(failure, `${failure} here`) }
const hangs: Behaviour = async () => await new Promise<never>(() => {})
const waitsForAbort: Behaviour = async (_hints, signal) => await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })

function registryOf (sources: Record<string, Source> = {}, resolvers: NameResolver[] = []): ProtocolRegistry {
  const descriptor = { id: 'test', schemes: ['ipfs'], topLevelDomains: ['eth'] }
  return new ProtocolRegistry([defineProtocol(descriptor, { resolvers, sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer, ...asHashingIpfsRow(row) })) })])
}

const request = (overrides: Partial<WalkRequest> = {}): WalkRequest =>
  ({ order: DEFAULT_WITH_IPFS, signal: new AbortController().signal, deadlineAt: Date.now() + TOTAL_MS, ...overrides })

const resolverOf = (id: string, answer: (report: StepReport | undefined) => Promise<NameRecord[]>, namespaces: Namespace[] = ['.eth'], title?: string): NameResolver =>
  ({ id, namespaces, ...(title !== undefined && { title }), resolve: async (_name, _signal, report) => await answer(report) })

const GATEWAYS_ON = setMode(DEFAULT_WITH_IPFS, IPFS_GATEWAYS, 'on')
const progressOf = (): LoadProgress => new LoadProgress(Date.now)

/** A step list that throws when a step is opened, and one whose steps throw on every call. */
const openFails = (): LoadProgress => new (class extends LoadProgress { override open (): StepHandle { throw new Error('open bug') } })()
const callsFail = (): LoadProgress => new (class extends LoadProgress {
  override open (): StepHandle {
    const bug = (): never => { throw new Error('step bug') }
    return { report: bug, done: bug, failed: bug, skipped: bug, asking: bug, setLimit: bug }
  }
})()

describe('ProtocolRegistry.resolve steps', () => {
  it('lists one name step for each resolver tried: the one that failed, then the one that answered', async () => {
    const down = resolverOf('first', async () => { throw new ResolutionError('unavailable', 'the node is down') }, ['.eth'], 'ENS')
    const second = resolverOf('second', async () => [contenthash(), server('https'), anchor])
    const progress = progressOf()
    await registryOf({}, [down, second]).resolve('vitalik.eth', undefined, progress)
    expect(progress.snapshot().steps).toEqual([
      { stage: 'name', by: 'ENS', label: 'Finding where vitalik.eth points', state: 'failed', detail: 'the node is down', startedMs: 0, endedMs: 0 },
      { stage: 'name', by: 'second', label: 'Finding where vitalik.eth points', state: 'done', detail: 'Found 3 records: IPFS, HTTPS, DDOC', startedMs: 0, endedMs: 0 }
    ])
  })

  it('does not list a resolver that was not tried', async () => {
    const first = resolverOf('first', async () => [contenthash()])
    const second = resolverOf('second', async () => [contenthash()])
    const off: NameResolver = { ...resolverOf('off', async () => [contenthash()]), available: () => false }
    const progress = progressOf()
    await registryOf({}, [off, first, second]).resolve('vitalik.eth', undefined, progress)
    expect(progress.snapshot().steps.map((step) => step.by)).toEqual(['first'])
  })

  it('words a step for a record or a record type, a failure that found nothing, and an address', async () => {
    const empty = resolverOf('empty', async () => [])
    const one = resolverOf('one', async () => [contenthash()])
    const progress = progressOf()
    await registryOf({}, [empty, one]).resolve('a.eth', undefined, progress)
    expect(progress.snapshot().steps.map((step) => [step.state, step.detail])).toEqual([['failed', 'no usable record'], ['done', 'Found 1 record: IPFS']])
    const address = progressOf()
    await registryOf({}, [resolverOf('ipfs-address', async () => [contenthash()], ['ipfs:'])]).resolve(`${CID}.ipfs.orivon`, undefined, address)
    expect(address.snapshot().steps[0]?.label).toBe('Reading the address')
  })

  it('ends every step failed when no resolver answers, and still throws what it threw', async () => {
    const a = resolverOf('a', async () => { throw new ResolutionError('not-found', 'no such name') })
    const b = resolverOf('b', async () => { throw new Error('a bug') })
    const progress = progressOf()
    await expect(registryOf({}, [a, b]).resolve('a.eth', undefined, progress)).rejects.toMatchObject({ failure: 'not-found' })
    expect(progress.snapshot().steps.map((step) => [step.state, step.detail])).toEqual([['failed', 'no such name'], ['failed', 'a bug']])
  })

  it('hands the resolver the report of its step, which says what it is doing while it runs', async () => {
    let finish: () => void = () => {}
    const slow = resolverOf('slow', async (report) => {
      report?.('asking the first node', 0.5)
      await new Promise<void>((resolve) => { finish = resolve })
      return [contenthash()]
    })
    const progress = progressOf()
    const resolving = registryOf({}, [slow]).resolve('a.eth', undefined, progress)
    await vi.advanceTimersByTimeAsync(1200)
    expect(progress.snapshot().steps).toEqual([{ stage: 'name', by: 'slow', label: 'Finding where a.eth points', state: 'running', detail: 'asking the first node', fraction: 0.5, startedMs: 0 }])
    finish()
    await resolving
    expect(progress.snapshot().steps[0]).toMatchObject({ state: 'done', endedMs: 1200 })
    expect(progress.snapshot().steps[0]).not.toHaveProperty('fraction')
  })

  it('hands the resolver no report when nobody watches, whether no progress is given or it is NO_PROGRESS', async () => {
    const seen: (StepReport | undefined)[] = []
    const resolver = resolverOf('r', async (report) => { seen.push(report); return [contenthash()] })
    const registry = registryOf({}, [resolver])
    await registry.resolve('a.eth')
    await registry.resolve('a.eth', undefined, NO_PROGRESS)
    expect(seen).toEqual([undefined, undefined])
    expect(NO_PROGRESS.snapshot().steps).toEqual([])
  })

  it('names the step after the resolver it asks at the time, so a title may change between loads', async () => {
    let title = 'Name resolver'
    const resolver: NameResolver = { id: 'name-resolver', namespaces: ['.eth'], get title () { return title }, resolve: async () => [contenthash()] }
    const registry = registryOf({}, [resolver])
    const progress = progressOf()
    await registry.resolve('a.eth', undefined, progress)
    title = 'Acme names'
    await registry.resolve('a.eth', undefined, progress)
    expect(progress.snapshot().steps.map((step) => step.by)).toEqual(['Name resolver', 'Acme names'])
  })

  it('is not failed by a listener that throws', async () => {
    const progress = progressOf()
    progress.onChange(() => { throw new Error('listener bug') })
    const resolved = await registryOf({}, [resolverOf('r', async () => [contenthash()])]).resolve('a.eth', undefined, progress)
    expect(resolved.records).toHaveLength(1)
  })

  it('answers and fails as it would whatever the step list does: a title that throws, a list that throws on open or on any call of a step', async () => {
    const titled: NameResolver = { id: 'plain', namespaces: ['.eth'], get title (): string { throw new Error('title bug') }, resolve: async () => [contenthash()] }
    const named = progressOf()
    expect((await registryOf({}, [titled]).resolve('a.eth', undefined, named)).resolver).toBe('plain')
    expect(named.snapshot().steps.map((step) => step.by)).toEqual(['plain'])
    for (const broken of [openFails(), callsFail()]) {
      expect((await registryOf({}, [resolverOf('r', async () => [contenthash()])]).resolve('a.eth', undefined, broken)).records).toHaveLength(1)
      await expect(registryOf({}, [resolverOf('r', async () => { throw new ResolutionError('not-found', 'no such name') })]).resolve('a.eth', undefined, broken)).rejects.toMatchObject({ failure: 'not-found' })
    }
  })

  it('works out which resolver answered before it ends the step, so a resolver that cannot say is a failed step and not a done one', async () => {
    const progress = progressOf()
    const states: string[] = []
    const resolver: NameResolver = { ...resolverOf('r', async () => [contenthash()]), answeredBy: () => { states.push(String(progress.snapshot().steps[0]?.state)); return 'r' } }
    await registryOf({}, [resolver]).resolve('a.eth', undefined, progress)
    expect(states).toEqual(['running'])
    const unsure = progressOf()
    const throwing: NameResolver = { ...resolverOf('t', async () => [contenthash()]), answeredBy: () => { throw new Error('cannot say') } }
    await expect(registryOf({}, [throwing]).resolve('a.eth', undefined, unsure)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(unsure.snapshot().steps).toMatchObject([{ state: 'failed', detail: 'cannot say' }])
  })
})

describe('ProtocolRegistry.walk steps', () => {
  it('lists the name step, a content step that did not answer in its row share of the time, then the content step that loaded', async () => {
    const ens = resolverOf('ens', async () => [contenthash()], ['.eth'], 'ENS')
    const node = source(IPFS_NODE, hangs)
    const gateways = source(IPFS_GATEWAYS)
    const registry = registryOf({ [IPFS_NODE]: node, [IPFS_GATEWAYS]: gateways }, [ens])
    const progress = progressOf()
    const resolved = await registry.resolve('a.eth', undefined, progress)
    const walking = registry.walk(resolved.name, resolved.records, request({ order: GATEWAYS_ON, progress }))
    await vi.advanceTimersByTimeAsync(TOTAL_MS / 2)
    await walking
    expect(progress.snapshot().steps).toEqual([
      { stage: 'name', by: 'ENS', label: 'Finding where a.eth points', state: 'done', detail: 'Found 1 record: IPFS', startedMs: 0, endedMs: 0 },
      { stage: 'content', by: rowNameOf(IPFS_NODE, IPFS_INSTALLED_ROWS), label: 'Loading the content', state: 'failed', detail: 'did not answer within 5 s', startedMs: 0, endedMs: 5000, limitMs: 5000 },
      { stage: 'content', by: rowNameOf(IPFS_GATEWAYS, IPFS_INSTALLED_ROWS), label: 'Loading the content', state: 'done', detail: 'verified', startedMs: 5000, endedMs: 5000, limitMs: 5000 }
    ])
  })

  it('words a step by the failure the walk recorded, and by what stands behind the bytes it loaded', async () => {
    const progress = progressOf()
    const registry = registryOf({ [IPFS_NODE]: source(IPFS_NODE, fails('unavailable')), [IPFS_GATEWAYS]: source(IPFS_GATEWAYS, async () => mounted(IPFS_GATEWAYS, null)) })
    await registry.walk('a.eth', [contenthash()], request({ order: GATEWAYS_ON, progress }))
    expect(progress.snapshot().steps.map((step) => [step.state, step.detail])).toEqual([['failed', 'unavailable here'], ['done', 'not checked']])
  })

  it('hands the source the report of its step, which says what it is doing while it runs', async () => {
    const node = source(IPFS_NODE, async (hints) => {
      hints?.report?.('3 of 4 blocks checked', 0.75)
      return await hangs(hints, undefined)
    })
    const progress = progressOf()
    const walking = registryOf({ [IPFS_NODE]: node }).walk('a.eth', [contenthash()], request({ progress })).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(2500)
    expect(progress.snapshot().steps).toEqual([{ stage: 'content', by: rowNameOf(IPFS_NODE, IPFS_INSTALLED_ROWS), label: 'Loading the content', state: 'running', detail: '3 of 4 blocks checked', fraction: 0.75, startedMs: 0, limitMs: TOTAL_MS }])
    await vi.advanceTimersByTimeAsync(TOTAL_MS)
    await walking
  })

  it('hands the source no report when nobody watches, whether no progress is given or it is NO_PROGRESS', async () => {
    const node = source(IPFS_NODE)
    const registry = registryOf({ [IPFS_NODE]: node })
    await registry.walk('a.eth', [contenthash()], request())
    await registry.walk('a.eth', [contenthash()], request({ progress: NO_PROGRESS }))
    expect(node.hints[0]).not.toHaveProperty('report')
    expect(node.hints[1]).not.toHaveProperty('report')
    expect(NO_PROGRESS.snapshot().steps).toEqual([])
  })

  it('lists the Ask row the walk stops at as asking for the person, with no limit', async () => {
    const progress = progressOf()
    const registry = registryOf({ [IPFS_NODE]: source(IPFS_NODE, fails('unavailable')), [IPFS_GATEWAYS]: source(IPFS_GATEWAYS) })
    const error = await registry.walk('a.eth', [contenthash()], request({ progress })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceOffered)
    expect(progress.snapshot().steps).toEqual([
      { stage: 'content', by: rowNameOf(IPFS_NODE, IPFS_INSTALLED_ROWS), label: 'Loading the content', state: 'failed', detail: 'unavailable here', startedMs: 0, endedMs: 0, limitMs: TOTAL_MS },
      { stage: 'content', by: rowNameOf(IPFS_GATEWAYS, IPFS_INSTALLED_ROWS), label: 'Loading the content', state: 'asking', detail: 'waiting for your answer', startedMs: 0 }
    ])
  })

  it('does not list an Ask row the walk did not stop at to ask', async () => {
    const progress = progressOf()
    const registry = registryOf({ [IPFS_NODE]: source(IPFS_NODE, fails('not-found')), [IPFS_GATEWAYS]: source(IPFS_GATEWAYS) })
    const error = await registry.walk('a.eth', [contenthash()], request({ progress })).catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(SourceOffered)
    expect(progress.snapshot().steps.map((step) => step.state)).toEqual(['failed'])
  })

  it('lists a source held back as asking, with the reason in a few words, and never opens it', async () => {
    const https = source('https', async () => mounted('https', null))
    const progress = progressOf()
    const error = await registryOf({ https }).walk('a.eth', [server('https')], request({ progress, holdUnchecked: ['https'] })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceHeld)
    expect(https.hints).toEqual([])
    expect(progress.snapshot().steps).toEqual([{ stage: 'content', by: rowNameOf('https'), label: 'Loading the content', state: 'asking', detail: 'a source Orivon cannot check, held until you answer', startedMs: 0 }])
    const node = progressOf()
    await registryOf({ [IPFS_NODE]: source(IPFS_NODE) }).walk('a.eth', [contenthash(unprovenChain)], request({ progress: node, holdUnchecked: ['node'] })).catch((e: unknown) => e)
    expect(node.snapshot().steps).toMatchObject([{ state: 'asking', detail: 'the Ethereum node dRPC does not prove its answers' }])
  })

  it('does not open a step for a record already found missing', async () => {
    const progress = progressOf()
    const registry = registryOf({ [IPFS_NODE]: source(IPFS_NODE, fails('not-found')), [IPFS_GATEWAYS]: source(IPFS_GATEWAYS) })
    await registry.walk('a.eth', [contenthash()], request({ progress, order: GATEWAYS_ON })).catch(() => undefined)
    expect(progress.snapshot().steps.map((step) => [step.by, step.state])).toEqual([[rowNameOf(IPFS_NODE, IPFS_INSTALLED_ROWS), 'failed']])
  })

  it('opens one step for each record a row tries', async () => {
    const progress = progressOf()
    const two = [typed('https', { kind: 'url', scheme: 'https', url: 'https://one.example/' }), typed('https', { kind: 'url', scheme: 'https', url: 'https://two.example/' })]
    const registry = registryOf({ https: source('https', async (_hints, _signal) => { throw new ResolutionError('unavailable', 'refused') }) })
    await registry.walk('a.eth', [...two, anchor], request({ progress })).catch(() => undefined)
    expect(progress.snapshot().steps.map((step) => [step.by, step.state, step.limitMs])).toEqual([[rowNameOf('https'), 'failed', TOTAL_MS / 2], [rowNameOf('https'), 'failed', TOTAL_MS]])
  })

  it('fails the running step when the whole load is aborted', async () => {
    const controller = new AbortController()
    const progress = progressOf()
    const walking = registryOf({ [IPFS_NODE]: source(IPFS_NODE, waitsForAbort) }).walk('a.eth', [contenthash()], request({ progress, signal: controller.signal })).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(300)
    controller.abort()
    await walking
    expect(progress.snapshot().steps).toMatchObject([{ state: 'failed', endedMs: 300 }])
    expect(progress.snapshot().steps[0]?.detail).toBeTruthy()
  })

  it('lists the Ask row as asking when the load is aborted before the walk reaches it, as when it stops there', async () => {
    const controller = new AbortController()
    const progress = progressOf()
    const registry = registryOf({ [IPFS_NODE]: source(IPFS_NODE, waitsForAbort), [IPFS_GATEWAYS]: source(IPFS_GATEWAYS) })
    const walking = registry.walk('a.eth', [contenthash()], request({ progress, signal: controller.signal })).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(300)
    controller.abort()
    expect(await walking).toBeInstanceOf(SourceOffered)
    expect(progress.snapshot().steps).toMatchObject([
      { by: rowNameOf(IPFS_NODE, IPFS_INSTALLED_ROWS), state: 'failed', endedMs: 300 },
      { by: rowNameOf(IPFS_GATEWAYS, IPFS_INSTALLED_ROWS), state: 'asking', detail: 'waiting for your answer' }
    ])
    const before = progressOf()
    const stopped = new AbortController()
    stopped.abort()
    expect(await registry.walk('a.eth', [contenthash()], request({ progress: before, signal: stopped.signal })).catch((e: unknown) => e)).toBeInstanceOf(SourceOffered)
    expect(before.snapshot().steps).toMatchObject([{ by: rowNameOf(IPFS_GATEWAYS, IPFS_INSTALLED_ROWS), state: 'asking' }])
  })

  it('lists a plain http row a site that keeps data is offered as asking, and loads it, with no stop, once the person said yes', async () => {
    const order = setMode(DEFAULT_WITH_IPFS, 'http', 'on')
    const progress = progressOf()
    const registry = registryOf({ http: source('http', async () => mounted('http', null)) })
    const error = await registry.walk('a.eth', [server('http')], request({ progress, order, holdsSiteData: true })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceOffered)
    expect(progress.snapshot().steps).toEqual([{ stage: 'content', by: rowNameOf('http'), label: 'Loading the content', state: 'asking', detail: 'plain HTTP cannot be checked, and this site keeps data here', startedMs: 0 }])
    const yes = progressOf()
    await registry.walk('a.eth', [server('http')], request({ progress: yes, order, holdsSiteData: true, consent: () => true }))
    expect(yes.snapshot().steps).toMatchObject([{ state: 'done', detail: 'unprotected' }])
  })

  it('lets a late report from a source whose time ran out change nothing', async () => {
    let late: StepReport | undefined
    const node = source(IPFS_NODE, async (hints) => { late = hints?.report; return await hangs(hints, undefined) })
    const progress = progressOf()
    const walking = registryOf({ [IPFS_NODE]: node }).walk('a.eth', [contenthash()], request({ progress })).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(TOTAL_MS)
    await walking
    const ended = progress.snapshot()
    late?.('still going', 0.9)
    expect(progress.snapshot()).toEqual(ended)
    expect(ended.steps[0]).toMatchObject({ state: 'failed', detail: 'did not answer within 10 s' })
  })

  it('is not failed by a listener that throws', async () => {
    const progress = progressOf()
    progress.onChange(() => { throw new Error('listener bug') })
    const walked = await registryOf({ [IPFS_NODE]: source(IPFS_NODE) }).walk('a.eth', [contenthash()], request({ progress }))
    expect(walked.site.servedFrom?.source).toBe(IPFS_NODE)
  })

  it('loads, fails and stops to ask as it would whatever the step list does: one that throws on open or on any call of a step', async () => {
    for (const broken of [openFails(), callsFail()]) {
      const sources = { [IPFS_NODE]: source(IPFS_NODE, fails('unavailable')), [IPFS_GATEWAYS]: source(IPFS_GATEWAYS) }
      expect((await registryOf(sources).walk('a.eth', [contenthash()], request({ progress: broken, order: GATEWAYS_ON }))).site.servedFrom?.source).toBe(IPFS_GATEWAYS)
      expect(await registryOf(sources).walk('a.eth', [contenthash()], request({ progress: broken })).catch((e: unknown) => e)).toBeInstanceOf(SourceOffered)
      expect(await registryOf({ https: source('https') }).walk('a.eth', [server('https')], request({ progress: broken, holdUnchecked: ['https'] })).catch((e: unknown) => e)).toBeInstanceOf(SourceHeld)
    }
  })

  it('leaves no step running when the callback that announces the row throws, and throws what it threw', async () => {
    const progress = progressOf()
    const node = source(IPFS_NODE)
    const error = await registryOf({ [IPFS_NODE]: node }).walk('a.eth', [contenthash()], request({ progress, loading: () => { throw new Error('announce bug') } })).catch((e: unknown) => e)
    expect(error).toMatchObject({ message: 'announce bug' })
    expect(node.hints).toEqual([])
    expect(progress.snapshot().steps).toEqual([])
  })
})
