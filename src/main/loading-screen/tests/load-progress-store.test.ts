import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEPT_AFTER_END_MS, LoadProgressStore, MAX_KEPT_LOADS, REPORTED_LOADS } from '../load-progress-store.js'
import type { ShippedRows } from '../load-progress-store.js'
import { FILES_COUNTED_FOR_MS } from '../../../protocols/resolution/progress.js'
import { LOAD_PROGRESS_INTERVAL_MS } from '../../../protocols/verifier-host/load-notices-protocol.js'
import type { LoadStep, LoadSteps, PageFiles } from '../../../protocols/resolution/progress.js'
import { ethOnTheIntegrationPath, noNamesOnThePath, packetRowId } from '../../integrations/tests/ens-row.test-helpers.js'
import { IPFS_DECLARATION, IPFS_DECLARATION_ID } from '../../../packages/ipfs/integration/declaration.js'
import { ipfsClaims } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { IPFS_ORIGIN } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'

/** The ids of the rows the packets of the build add: the `.eth` resolver's is one, and the IPFS reader's. */
const LISTED_ID = packetRowId({ address: 'names.example' }, 'resolver')
const IPFS_ID = `${IPFS_ORIGIN}#${IPFS_DECLARATION_ID}`
const LISTED = new Set([LISTED_ID, IPFS_ID])

// A host reads as a name of `.eth` once a resolver of it is on the integration path, and as a name of `ipfs:` once the reader claims the scheme, as the registry puts them in a running browser.
beforeEach(() => { ethOnTheIntegrationPath(); BUILTIN_ADDRESSES.claimSchemes(ipfsClaims()) })
afterEach(() => { noNamesOnThePath(); BUILTIN_ADDRESSES.claimSchemes([]) })

/** The registry as a browser holds it: a name resolver and the IPFS reader (a protocol row for each of its schemes) that packets of the build add, and a resolver the person added for `.sol`. */
const REGISTRY: ReturnType<ShippedRows> = [
  { id: LISTED_ID, type: 'name-resolution', key: '.eth', name: "Orivon's ENS resolver", builtIn: false },
  ...IPFS_DECLARATION.schemes.map((scheme) => ({ id: IPFS_ID, type: 'protocol' as const, key: scheme, name: IPFS_DECLARATION.name, builtIn: false, declaration: IPFS_DECLARATION })),
  { id: 'https://solana.example#names', type: 'name-resolution', key: '.sol', name: 'Solana names', builtIn: false }
]
const storeOf = (now?: () => number, rows: ShippedRows = () => REGISTRY): LoadProgressStore => new LoadProgressStore(now, rows, LISTED)

const NAME: LoadStep = { stage: 'name', by: "Orivon's ENS resolver", label: 'Finding where vitalik.eth points', state: 'done', detail: 'Found 2 records: IPFS, Swarm', startedMs: 0, endedMs: 800 }
const CONTENT: LoadStep = { stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content', state: 'done', detail: 'verified', startedMs: 800, endedMs: 2300, limitMs: 6000 }
const PAGE: LoadStep = { stage: 'page', by: "Orivon's IPFS node", label: 'Fetching /private/page.html', state: 'done', detail: '120 KB', startedMs: 2300, endedMs: 2500 }

const loadAt = (startedAt: number, over: Partial<LoadSteps> = {}): LoadSteps => ({ startedAt, steps: [NAME], ...over })
const ended = (startedAt: number, how: 'loaded' | 'failed' = 'loaded'): LoadSteps => loadAt(startedAt, { steps: [NAME, CONTENT, PAGE], ended: how })

const clockOf = (): { now: number, read: () => number } => {
  const clock = { now: 1_000, read: () => clock.now }
  return clock
}

describe('LoadProgressStore: the steps kept for the loading screen', () => {
  it('keeps the latest steps of each host in each partition, and tells those who watch that pair', () => {
    const store = storeOf()
    const watched = vi.fn()
    const other = vi.fn()
    store.onLoadProgress('a.eth', 'https://a.eth', 'direct', watched)
    store.onLoadProgress('a.eth', 'https://b.example', 'direct', other)
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(10))
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(10, { steps: [NAME, CONTENT] }))
    expect(watched).toHaveBeenCalledTimes(2)
    expect(watched).toHaveBeenLastCalledWith(loadAt(10, { steps: [NAME, CONTENT] }))
    expect(other).not.toHaveBeenCalled()
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.steps).toHaveLength(2)
    expect(store.latest('a.eth', 'https://b.example', 'direct')).toBeUndefined()
    expect(store.latest('b.eth', 'https://a.eth', 'direct')).toBeUndefined()
  })

  it('keeps the same name opened over two routes as two loads, each told to those who watch its route', () => {
    const store = storeOf()
    const direct = vi.fn()
    const tunnelled = vi.fn()
    store.onLoadProgress('a.eth', 'https://a.eth', 'direct', direct)
    store.onLoadProgress('a.eth', 'https://a.eth', 'nym', tunnelled)
    store.record('a.eth', 'https://a.eth', 'nym', loadAt(10))
    expect(direct).not.toHaveBeenCalled()
    expect(tunnelled).toHaveBeenCalledTimes(1)
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(5, { steps: [NAME, CONTENT] }))
    expect(direct).toHaveBeenCalledTimes(1)
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.steps).toHaveLength(2)
    expect(store.latest('a.eth', 'https://a.eth', 'nym')?.steps).toHaveLength(1)
    expect(store.latest('a.eth', 'https://a.eth', 'socks5')).toBeUndefined()
  })

  it('does not let a load over one route end, or pass for late, a load over another', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'nym', ended(100))
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(10))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.ended).toBeUndefined()
    expect(store.latest('a.eth', 'https://a.eth', 'nym')?.ended).toBe('loaded')
  })

  it('tells a watcher that arrives late what is kept, and stops telling it after it unsubscribes', async () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(10))
    const late = vi.fn()
    const off = store.onLoadProgress('a.eth', 'https://a.eth', 'direct', late)
    await Promise.resolve()
    expect(late).toHaveBeenCalledWith(loadAt(10))
    off()
    off()
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(10, { steps: [NAME, CONTENT] }))
    expect(late).toHaveBeenCalledTimes(1)
  })

  it('lets a watcher unsubscribe on the first steps it is told, the load that ended being kept', async () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    const heard: LoadSteps[] = []
    const off = store.onLoadProgress('a.eth', 'https://a.eth', 'direct', (steps) => {
      heard.push(steps)
      if (steps.ended !== undefined) off()
    })
    await Promise.resolve()
    expect(heard).toEqual([ended(10)])
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(20))
    expect(heard).toHaveLength(1)
  })

  it('does not tell a watcher that unsubscribed before the kept steps reach it', async () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(10))
    const late = vi.fn()
    store.onLoadProgress('a.eth', 'https://a.eth', 'direct', late)()
    await Promise.resolve()
    expect(late).not.toHaveBeenCalled()
  })

  it('tells a new watcher the steps as they are when it is told, not as they were when it subscribed', async () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(10))
    const heard: LoadSteps[] = []
    store.onLoadProgress('a.eth', 'https://a.eth', 'direct', (steps) => { heard.push(steps) })
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    await Promise.resolve()
    expect(heard[0]).toEqual(ended(10))
    expect(heard.at(-1)).toEqual(ended(10))
  })

  it('does not let a watcher that throws keep the others from being told', () => {
    const store = storeOf()
    const heard = vi.fn()
    store.onLoadProgress('a.eth', 'https://a.eth', 'direct', () => { throw new Error('a window is gone') })
    store.onLoadProgress('a.eth', 'https://a.eth', 'direct', heard)
    expect(() => { store.record('a.eth', 'https://a.eth', 'direct', loadAt(10)) }).not.toThrow()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('keeps a load that is going however long it takes, and one that ended for a minute', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('going.eth', 'https://going.eth', 'direct', loadAt(10))
    store.record('done.eth', 'https://done.eth', 'direct', ended(10))
    clock.now += KEPT_AFTER_END_MS - 1
    expect(store.latest('done.eth', 'https://done.eth', 'direct')?.ended).toBe('loaded')
    clock.now += 1
    expect(store.latest('done.eth', 'https://done.eth', 'direct')).toBeUndefined()
    clock.now += 60 * KEPT_AFTER_END_MS
    expect(store.latest('going.eth', 'https://going.eth', 'direct')).toBeDefined()
  })

  it('forgets what ended a minute ago when the next load is recorded, so nothing waits for a reader to free it', async () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('done.eth', 'https://done.eth', 'direct', ended(10))
    clock.now += KEPT_AFTER_END_MS
    store.record('next.eth', 'https://next.eth', 'direct', loadAt(20))
    const late = vi.fn()
    store.onLoadProgress('done.eth', 'https://done.eth', 'direct', late)
    await Promise.resolve()
    expect(late).not.toHaveBeenCalled()
  })

  it('keeps at most 64 loads, the longest unheard of dropped first', () => {
    const store = storeOf()
    for (let index = 0; index < MAX_KEPT_LOADS + 10; index++) store.record(`n${String(index)}.eth`, 'https://p.example', 'direct', loadAt(index))
    expect(store.latest('n0.eth', 'https://p.example', 'direct')).toBeUndefined()
    expect(store.latest('n9.eth', 'https://p.example', 'direct')).toBeUndefined()
    expect(store.latest('n10.eth', 'https://p.example', 'direct')).toBeDefined()
    expect(store.latest(`n${String(MAX_KEPT_LOADS + 9)}.eth`, 'https://p.example', 'direct')).toBeDefined()
    store.record('n10.eth', 'https://p.example', 'direct', loadAt(500))
    store.record('another.eth', 'https://p.example', 'direct', loadAt(600))
    expect(store.latest('n10.eth', 'https://p.example', 'direct')).toBeDefined()
    expect(store.latest('n11.eth', 'https://p.example', 'direct')).toBeUndefined()
  })

  it('keeps the newer load when a message of an older one arrives late, and an ended load when the same one is told again', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(50, { steps: [NAME, CONTENT] }))
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(40))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.startedAt).toBe(50)
    store.record('a.eth', 'https://a.eth', 'direct', ended(50))
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(50, { steps: [NAME] }))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.ended).toBe('loaded')
    store.record('a.eth', 'https://a.eth', 'direct', loadAt(60))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.ended).toBeUndefined()
  })
})

describe('LoadProgressStore: the host that ran the loads is gone', () => {
  const going: LoadStep = { stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content', state: 'running', detail: '3 blocks', fraction: 0.4, startedMs: 800 }

  it('ends every load still going as failed, its running step stopped, and leaves the loads that ended as they are', () => {
    const clock = clockOf()
    clock.now = 1_700_000_005_000
    const store = storeOf(clock.read)
    store.record('going.eth', 'https://going.eth', 'direct', loadAt(1_700_000_000_000, { steps: [NAME, going] }))
    store.record('done.eth', 'https://done.eth', 'direct', ended(1_700_000_001_000))
    store.failRunning()
    const stopped = store.latest('going.eth', 'https://going.eth', 'direct')
    expect(stopped?.ended).toBe('failed')
    expect(stopped?.steps[0]).toEqual(NAME)
    expect(stopped?.steps[1]).toEqual({ stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content', state: 'failed', detail: 'stopped', startedMs: 800, endedMs: 5000 })
    expect(store.latest('done.eth', 'https://done.eth', 'direct')).toEqual(ended(1_700_000_001_000))
  })

  it('tells the watchers of a stopped load, and tells a report it, once', () => {
    const store = storeOf(() => 1_700_000_005_000)
    store.record('going.eth', 'https://going.eth', 'direct', loadAt(1_700_000_000_000, { steps: [NAME, going] }))
    const heard = vi.fn()
    store.onLoadProgress('going.eth', 'https://going.eth', 'direct', heard)
    store.failRunning()
    store.failRunning()
    expect(heard).toHaveBeenCalledTimes(1)
    expect(heard.mock.calls[0]?.[0]).toMatchObject({ ended: 'failed' })
    expect(store.readings()).toEqual([{ namespace: '.eth', outcome: 'failed', ms: 5000, steps: [{ stage: 'name', by: "Orivon's ENS resolver", state: 'done', ms: 800 }, { stage: 'content', by: "Orivon's IPFS node", state: 'failed', ms: 4200 }] }])
  })

  it('keeps a stopped load for a minute like any load that ended, and never ends a step before it began', () => {
    const clock = clockOf()
    clock.now = 1_700_000_000_100
    const store = storeOf(clock.read)
    store.record('going.eth', 'https://going.eth', 'direct', loadAt(1_700_000_000_000, { steps: [{ ...going, startedMs: 5000 }] }))
    store.failRunning()
    expect(store.latest('going.eth', 'https://going.eth', 'direct')?.steps[0]?.endedMs).toBe(5000)
    clock.now += KEPT_AFTER_END_MS
    expect(store.latest('going.eth', 'https://going.eth', 'direct')).toBeUndefined()
  })

  it('leaves a step that asks as it was, as the load\'s own end does', () => {
    const store = storeOf(() => 1_700_000_005_000)
    const asking: LoadStep = { ...going, state: 'asking', detail: 'waiting for your answer' }
    delete (asking as { fraction?: number }).fraction
    store.record('ask.eth', 'https://ask.eth', 'direct', loadAt(1_700_000_000_000, { steps: [NAME, asking] }))
    store.failRunning()
    expect(store.latest('ask.eth', 'https://ask.eth', 'direct')?.steps[1]).toEqual(asking)
    expect(store.latest('ask.eth', 'https://ask.eth', 'direct')?.ended).toBe('failed')
  })
})

describe('LoadProgressStore: the loads a report tells', () => {
  it('lists the last 20 loads that ended, newest first, and none that is going', () => {
    const store = storeOf()
    store.record('going.eth', 'https://going.eth', 'direct', loadAt(1))
    for (let index = 0; index < REPORTED_LOADS + 5; index++) store.record(`n${String(index)}.eth`, `https://n${String(index)}.eth`, 'direct', ended(100 + index, index % 2 === 0 ? 'loaded' : 'failed'))
    const readings = store.readings()
    expect(readings).toHaveLength(REPORTED_LOADS)
    expect(readings[0]?.outcome).toBe('loaded')
    expect(readings[1]?.outcome).toBe('failed')
  })

  it('tells one load once, however many times its end is told', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    store.record('a.eth', 'https://a.eth', 'direct', ended(11, 'failed'))
    expect(store.readings().map((reading) => reading.outcome)).toEqual(['failed', 'loaded'])
  })

  it('names the kind of name and never the name: not the host, not the partition, not a line a step said', () => {
    const store = storeOf()
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', ended(10))
    store.record('bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon', 'https://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon', 'direct', ended(11))
    const readings = store.readings()
    expect(readings.map((reading) => reading.namespace)).toEqual(['ipfs:', '.eth'])
    const text = JSON.stringify(readings)
    for (const secret of ['vitalik', 'bafybei', 'private', 'page.html', 'Found 2 records', 'Finding where', '120 KB', 'https://']) expect(text).not.toContain(secret)
  })

  it('tells how each step ended and how long it took, and the load in all', () => {
    const store = storeOf()
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', ended(10))
    expect(store.readings()[0]).toEqual({
      namespace: '.eth',
      outcome: 'loaded',
      ms: 2500,
      steps: [
        { stage: 'name', by: "Orivon's ENS resolver", state: 'done', ms: 800 },
        { stage: 'content', by: "Orivon's IPFS node", state: 'done', ms: 1500 },
        { stage: 'page', by: "Orivon's IPFS node", state: 'done', ms: 200 }
      ]
    })
  })

  it('counts a step that was still going when the load ended up to the end of the load', () => {
    const store = storeOf()
    const going: LoadStep = { stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content', state: 'running', startedMs: 800 }
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', loadAt(10, { steps: [NAME, { ...going }, { ...CONTENT, startedMs: 800, endedMs: 4000 }], ended: 'failed' }))
    expect(store.readings()[0]?.steps.map((step) => step.ms)).toEqual([800, 3200, 3200])
  })

  it('names an installed integration "installed", in its steps and for its namespace', () => {
    const store = storeOf()
    const installed: LoadStep = { ...CONTENT, by: "Somebody's gateway for Solana" }
    store.record('name.sol', 'https://name.sol', 'direct', loadAt(10, { steps: [{ ...NAME, by: 'Solana names, then Mine' }, installed], ended: 'loaded' }))
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', loadAt(11, { steps: [{ ...NAME, by: 'ENS, then Somebody' }, { ...CONTENT, by: 'IPFS Mine' }], ended: 'loaded' }))
    const readings = store.readings()
    expect(readings[0]?.steps.map((step) => step.by)).toEqual(['installed', 'installed'])
    expect(readings[1]).toMatchObject({ namespace: 'installed' })
    expect(readings[1]?.steps.map((step) => step.by)).toEqual(['installed', 'installed'])
    expect(JSON.stringify(readings)).not.toMatch(/Solana|Somebody|Mine/)
  })

  it('carries the namespace and the name of a name resolver the browser ships, as the registry holds them, and nothing of one the person added', () => {
    const store = storeOf()
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', loadAt(10, { steps: [{ ...NAME, by: "Orivon's ENS resolver" }], ended: 'loaded' }))
    store.record('name.sol', 'https://name.sol', 'direct', loadAt(11, { steps: [{ ...NAME, by: 'Solana names' }], ended: 'loaded' }))
    const [sol, eth] = store.readings()
    expect([eth?.namespace, eth?.steps[0]?.by]).toEqual(['.eth', "Orivon's ENS resolver"])
    expect([sol?.namespace, sol?.steps[0]?.by]).toEqual(['installed', 'installed'])
  })

  it('does not take a resolver the person added for a name resolver the build lists, whatever it is called and whatever it is for', () => {
    const person: ReturnType<ShippedRows> = [{ id: 'https://mine.example#eth', type: 'name-resolution', key: '.eth', name: "Orivon's ENS resolver", builtIn: false }]
    const store = storeOf(undefined, () => person)
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', loadAt(10, { steps: [NAME], ended: 'loaded' }))
    expect([store.readings()[0]?.namespace, store.readings()[0]?.steps[0]?.by]).toEqual(['installed', 'installed'])
  })

  it('carries no top-level domain when the registry holds no row of the browser\'s own for it, and is read again at each load', () => {
    let rows: ReturnType<ShippedRows> = []
    const store = storeOf(undefined, () => rows)
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', loadAt(10, { steps: [{ ...NAME, by: 'Somebody' }], ended: 'loaded' }))
    expect(store.readings()[0]?.namespace).toBe('installed')
    rows = REGISTRY
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', loadAt(20, { steps: [NAME], ended: 'loaded' }))
    expect(store.readings()[0]?.namespace).toBe('.eth')
  })

  it('does not take an installed resolver for a built-in one, whatever it is called', async () => {
    const { installedResolverTitle } = await import('../../../protocols/resolution/records.js')
    const store = storeOf()
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', loadAt(10, { steps: [{ ...NAME, by: installedResolverTitle('ENS') }, { ...NAME, by: installedResolverTitle('swarm') }], ended: 'loaded' }))
    expect(store.readings()[0]?.steps.map((step) => step.by)).toEqual(['installed', 'installed'])
  })

  it('tells a step as installed when a row the person added goes by the name it carries, even a name of the browser\'s own list', async () => {
    const { RESOLVER_TITLES } = await import('../../../protocols/resolution/records.js')
    expect(RESOLVER_TITLES).toContain('Arweave')
    const rows: ReturnType<ShippedRows> = [
      ...REGISTRY,
      { id: 'https://mine.example#arweave', type: 'name-resolution', key: '.sol', name: 'Arweave', builtIn: false },
      { id: 'https://mine.example#ipfs', type: 'protocol', key: 'mine', name: IPFS_DECLARATION.name, builtIn: false, declaration: IPFS_DECLARATION }
    ]
    const store = storeOf(undefined, () => rows)
    const steps = [{ ...NAME, by: 'Arweave' }, { ...NAME, by: IPFS_DECLARATION.name }, { ...NAME, by: 'Swarm' }]
    steps.forEach((step, index) => { store.record(`n${String(index)}.eth`, 'https://p.example', 'direct', loadAt(index, { steps: [step], ended: 'loaded' })) })
    expect(store.readings().map((reading) => reading.steps[0]?.by).reverse()).toEqual(['installed', 'installed', 'Swarm'])
  })

  it('keeps the words of every built-in resolver and row of the load order', async () => {
    const { BUILTIN_ROW_IDS, rowNameOf } = await import('../../../protocols/resolution/load-order.js')
    const { RESOLVER_TITLES, installedResolverTitle } = await import('../../../protocols/resolution/records.js')
    const store = storeOf()
    const names = [...RESOLVER_TITLES, ...BUILTIN_ROW_IDS.map((id) => rowNameOf(id))]
    expect(installedResolverTitle('ENS')).not.toBe('ENS')
    names.forEach((by, index) => { store.record(`n${String(index)}.eth`, 'https://p.example', 'direct', loadAt(index, { steps: [{ ...NAME, by }], ended: 'loaded' })) })
    expect(store.readings().map((reading) => reading.steps[0]?.by).reverse()).toEqual(names)
  })

  it('does not reach a report once its load has been forgotten from the screen, nor drop for the cap on loads kept', () => {
    const store = storeOf()
    for (let index = 0; index < MAX_KEPT_LOADS + 10; index++) store.record(`n${String(index)}.eth`, 'https://p.example', 'direct', ended(index))
    expect(store.readings()).toHaveLength(REPORTED_LOADS)
  })
})

describe('LoadProgressStore: the files a page asks for after its load ended', () => {
  const files = (over: Partial<PageFiles> = {}): PageFiles => ({ asked: 4, served: 1, failed: 0, bytes: 2048, waiting: '/assets/index.js', lastEndedMs: 2600, ...over })
  const withFiles = (startedAt: number, counted: PageFiles | undefined, how: 'loaded' | 'failed' = 'loaded'): LoadSteps => ({ ...ended(startedAt, how), ...(counted !== undefined && { files: counted }) })

  it('is held longer than the host counts files, by more than the interval its last message can wait', () => {
    expect(FILES_COUNTED_FOR_MS + LOAD_PROGRESS_INTERVAL_MS).toBeLessThan(KEPT_AFTER_END_MS)
  })

  it('does not record a load again when a late message of it arrives after it was forgotten', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    clock.now += KEPT_AFTER_END_MS
    expect(store.latest('a.eth', 'https://a.eth', 'direct')).toBeUndefined()
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files()))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')).toBeUndefined()
    expect(store.readings()).toHaveLength(1)
    expect(store.readings()[0]).not.toHaveProperty('files')
  })

  it('records the next load of a name that was forgotten, and a load of another name or route that began at the same time', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    clock.now += KEPT_AFTER_END_MS
    store.record('a.eth', 'https://a.eth', 'direct', ended(11))
    store.record('b.eth', 'https://b.eth', 'direct', ended(10))
    store.record('a.eth', 'https://a.eth', 'nym', ended(10))
    expect(store.readings()).toHaveLength(4)
  })

  it('remembers the loads it saw end for no more than it keeps loads', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    for (let index = 0; index < MAX_KEPT_LOADS + 5; index++) store.record(`n${String(index)}.eth`, 'https://p.example', 'direct', ended(index))
    clock.now += KEPT_AFTER_END_MS
    store.record('n0.eth', 'https://p.example', 'direct', ended(0))
    store.record(`n${String(MAX_KEPT_LOADS + 4)}.eth`, 'https://p.example', 'direct', ended(MAX_KEPT_LOADS + 4))
    expect(store.readings()[0]?.outcome).toBe('loaded')
    expect(store.readings()).toHaveLength(REPORTED_LOADS)
    expect(store.latest('n0.eth', 'https://p.example', 'direct')).toBeDefined()
    expect(store.latest(`n${String(MAX_KEPT_LOADS + 4)}.eth`, 'https://p.example', 'direct')).toBeUndefined()
  })

  it('takes only the files of a message that follows the end of the same load: the steps and the end stay, and the watchers are told', () => {
    const store = storeOf()
    const heard = vi.fn()
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files()))
    store.onLoadProgress('a.eth', 'https://a.eth', 'direct', heard)
    store.record('a.eth', 'https://a.eth', 'direct', { ...withFiles(10, files({ asked: 6, served: 5, waiting: '/b.css', bytes: 9000 })), steps: [NAME], folded: 9 })
    const kept = store.latest('a.eth', 'https://a.eth', 'direct')
    expect(kept?.files).toEqual(files({ asked: 6, served: 5, waiting: '/b.css', bytes: 9000 }))
    expect(kept?.steps).toEqual([NAME, CONTENT, PAGE])
    expect(kept?.ended).toBe('loaded')
    expect(kept).not.toHaveProperty('folded')
    expect(heard).toHaveBeenLastCalledWith(kept)
  })

  it('takes the files of a load that ended with none, the first time they are told', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files()))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.files).toEqual(files())
  })

  it('drops a message in which any count went down, and one that tells no files', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files({ asked: 6, served: 3, failed: 1, bytes: 5000 })))
    for (const lower of [{ asked: 5 }, { served: 2 }, { failed: 0 }, { bytes: 4999 }]) {
      store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files({ asked: 6, served: 3, failed: 1, bytes: 5000, ...lower })))
    }
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.files).toEqual(files({ asked: 6, served: 3, failed: 1, bytes: 5000 }))
  })

  it('takes the files a reload cancelled after the load ended, and drops a count of them that went down', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files({ asked: 12, served: 7, failed: 0, bytes: 5000 })))
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files({ asked: 12, served: 7, failed: 0, cancelled: 5, bytes: 5200 })))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.files).toEqual(files({ asked: 12, served: 7, failed: 0, cancelled: 5, bytes: 5200 }))
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files({ asked: 12, served: 7, failed: 0, cancelled: 4, bytes: 5200 })))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.files?.cancelled).toBe(5)
  })

  it('takes counts that stay as they are, with another file waited for', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files()))
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files({ waiting: '/other.js' })))
    expect(store.latest('a.eth', 'https://a.eth', 'direct')?.files?.waiting).toBe('/other.js')
  })

  it('never takes files for a load that failed, a load that goes, or a load of another time', () => {
    const store = storeOf()
    store.record('failed.eth', 'https://failed.eth', 'direct', ended(10, 'failed'))
    store.record('failed.eth', 'https://failed.eth', 'direct', withFiles(10, files(), 'loaded'))
    expect(store.latest('failed.eth', 'https://failed.eth', 'direct')?.files).toBeUndefined()
    store.record('late.eth', 'https://late.eth', 'direct', ended(50))
    store.record('late.eth', 'https://late.eth', 'direct', withFiles(40, files()))
    expect(store.latest('late.eth', 'https://late.eth', 'direct')?.files).toBeUndefined()
    store.record('late.eth', 'https://late.eth', 'direct', { ...loadAt(50), files: files() })
    expect(store.latest('late.eth', 'https://late.eth', 'direct')?.files).toBeUndefined()
  })

  it('goes on with the files of the new load when the page is loaded again', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files()))
    store.record('a.eth', 'https://a.eth', 'direct', { ...loadAt(70), files: files({ asked: 1, served: 0, bytes: 0 }) })
    expect(store.latest('a.eth', 'https://a.eth', 'direct')).toMatchObject({ startedAt: 70, files: { asked: 1 } })
  })

  it('updates the reading of the load that ended instead of adding one, with counts and the time of the last file, never a path', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', ended(10))
    expect(store.readings()[0]).not.toHaveProperty('files')
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, files({ asked: 6, served: 4, failed: 1, bytes: 777, lastEndedMs: 3200.6 })))
    expect(store.readings()).toHaveLength(1)
    expect(store.readings()[0]?.files).toEqual({ asked: 6, served: 4, failed: 1, bytes: 777, lastMs: 3201 })
    expect(JSON.stringify(store.readings())).not.toContain('/assets')
    store.record('b.eth', 'https://b.eth', 'direct', ended(20))
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, { asked: 9, served: 8, failed: 1, bytes: 900 }))
    expect(store.readings().map((reading) => reading.files)).toEqual([undefined, { asked: 9, served: 8, failed: 1, bytes: 900 }])
  })

  it('tells a report how many of the files the page asked for were cancelled, as a count', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, { asked: 12, served: 7, failed: 0, cancelled: 5, bytes: 50, lastEndedMs: 12 }))
    expect(store.readings()[0]?.files).toEqual({ asked: 12, served: 7, failed: 0, cancelled: 5, bytes: 50, lastMs: 12 })
  })

  it('tells a report the files a load had counted when it ended', () => {
    const store = storeOf()
    store.record('a.eth', 'https://a.eth', 'direct', withFiles(10, { asked: 2, served: 2, failed: 0, bytes: 50, lastEndedMs: 12 }))
    expect(store.readings()[0]?.files).toEqual({ asked: 2, served: 2, failed: 0, bytes: 50, lastMs: 12 })
  })
})

describe('LoadProgressStore: when the page of a load was shown', () => {
  const loaded = (startedAt: number): LoadSteps => ended(startedAt)

  it('adds the time from the load\'s start to the reading of the load that ended well, once', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('a.eth', 'https://a.eth', 'direct', loaded(400))
    clock.now = 3_400
    store.pageShown('a.eth', 'https://a.eth', 'direct', 400)
    expect(store.readings()[0]).toMatchObject({ outcome: 'loaded', ms: 2500, shownMs: 3000 })
    clock.now = 9_000
    store.pageShown('a.eth', 'https://a.eth', 'direct', 400)
    expect(store.readings()[0]?.shownMs).toBe(3000)
    expect(store.readings()).toHaveLength(1)
  })

  it('leaves a reading with no time as it was, and every other reading alone', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('a.eth', 'https://a.eth', 'direct', loaded(10))
    store.record('b.eth', 'https://b.eth', 'direct', loaded(20))
    expect(store.readings()[0]).not.toHaveProperty('shownMs')
    clock.now = 2_000
    store.pageShown('a.eth', 'https://a.eth', 'direct', 10)
    expect(store.readings().map((reading) => reading.shownMs)).toEqual([undefined, 1990])
  })

  it('takes it only for the load that began at that time, over that route and in that partition', () => {
    const store = storeOf(clockOf().read)
    store.record('a.eth', 'https://a.eth', 'direct', loaded(10))
    store.pageShown('a.eth', 'https://a.eth', 'direct', 9)
    store.pageShown('a.eth', 'https://a.eth', 'direct', 11)
    store.pageShown('a.eth', 'https://a.eth', 'nym', 10)
    store.pageShown('a.eth', 'https://b.example', 'direct', 10)
    store.pageShown('b.eth', 'https://a.eth', 'direct', 10)
    expect(store.readings()[0]).not.toHaveProperty('shownMs')
  })

  it('takes it for no load that failed or is still going', () => {
    const store = storeOf(clockOf().read)
    store.record('failed.eth', 'https://failed.eth', 'direct', ended(10, 'failed'))
    store.record('going.eth', 'https://going.eth', 'direct', loadAt(10))
    store.pageShown('failed.eth', 'https://failed.eth', 'direct', 10)
    store.pageShown('going.eth', 'https://going.eth', 'direct', 10)
    store.record('going.eth', 'https://going.eth', 'direct', ended(10))
    expect(store.readings().map((reading) => reading.shownMs)).toEqual([undefined, undefined])
  })

  it('takes it for no load it has forgotten, and for none it never heard of', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('a.eth', 'https://a.eth', 'direct', loaded(10))
    clock.now += KEPT_AFTER_END_MS
    store.pageShown('a.eth', 'https://a.eth', 'direct', 10)
    store.pageShown('never.eth', 'https://never.eth', 'direct', 10)
    expect(store.readings()[0]).not.toHaveProperty('shownMs')
  })

  it('keeps it when the page asks for more files afterwards', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('a.eth', 'https://a.eth', 'direct', loaded(10))
    store.record('b.eth', 'https://b.eth', 'direct', loaded(20))
    clock.now = 1_500
    store.pageShown('a.eth', 'https://a.eth', 'direct', 10)
    store.record('a.eth', 'https://a.eth', 'direct', { ...loaded(10), files: { asked: 2, served: 2, failed: 0, bytes: 9, lastEndedMs: 40 } })
    expect(store.readings()).toHaveLength(2)
    expect(store.readings().find((reading) => reading.files !== undefined)).toMatchObject({ shownMs: 1490, files: { asked: 2 } })
  })

  it('never takes a negative time, and rounds to a whole millisecond', () => {
    const clock = clockOf()
    const store = storeOf(clock.read)
    store.record('a.eth', 'https://a.eth', 'direct', loaded(5_000))
    store.pageShown('a.eth', 'https://a.eth', 'direct', 5_000)
    expect(store.readings()[0]?.shownMs).toBe(0)
    store.record('b.eth', 'https://b.eth', 'direct', loaded(100.4))
    clock.now = 1_000.2
    store.pageShown('b.eth', 'https://b.eth', 'direct', 100.4)
    expect(store.readings()[0]?.shownMs).toBe(900)
  })

  it('tells a report nothing that names the load', () => {
    const store = storeOf(clockOf().read)
    store.record('vitalik.eth', 'https://vitalik.eth', 'direct', loaded(10))
    store.pageShown('vitalik.eth', 'https://vitalik.eth', 'direct', 10)
    expect(Object.keys(store.readings()[0] ?? {})).toEqual(['namespace', 'outcome', 'ms', 'steps', 'shownMs'])
    expect(JSON.stringify(store.readings())).not.toMatch(/vitalik|https:/)
  })
})
