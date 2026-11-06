import { describe, expect, it, vi } from 'vitest'
import { KEPT_AFTER_END_MS, LoadProgressStore, MAX_KEPT_LOADS, REPORTED_LOADS } from '../load-progress-store.js'
import type { LoadStep, LoadSteps } from '../../../protocols/resolution/progress.js'

const NAME: LoadStep = { stage: 'name', by: 'ENS', label: 'Finding where vitalik.eth points', state: 'done', detail: 'Found 2 records: IPFS, Swarm', startedMs: 0, endedMs: 800 }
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
    const store = new LoadProgressStore()
    const watched = vi.fn()
    const other = vi.fn()
    store.onLoadProgress('a.eth', 'https://a.eth', watched)
    store.onLoadProgress('a.eth', 'https://b.example', other)
    store.record('a.eth', 'https://a.eth', loadAt(10))
    store.record('a.eth', 'https://a.eth', loadAt(10, { steps: [NAME, CONTENT] }))
    expect(watched).toHaveBeenCalledTimes(2)
    expect(watched).toHaveBeenLastCalledWith(loadAt(10, { steps: [NAME, CONTENT] }))
    expect(other).not.toHaveBeenCalled()
    expect(store.latest('a.eth', 'https://a.eth')?.steps).toHaveLength(2)
    expect(store.latest('a.eth', 'https://b.example')).toBeUndefined()
    expect(store.latest('b.eth', 'https://a.eth')).toBeUndefined()
  })

  it('tells a watcher that arrives late what is kept, at once, and stops telling it after it unsubscribes', () => {
    const store = new LoadProgressStore()
    store.record('a.eth', 'https://a.eth', loadAt(10))
    const late = vi.fn()
    const off = store.onLoadProgress('a.eth', 'https://a.eth', late)
    expect(late).toHaveBeenCalledWith(loadAt(10))
    off()
    off()
    store.record('a.eth', 'https://a.eth', loadAt(10, { steps: [NAME, CONTENT] }))
    expect(late).toHaveBeenCalledTimes(1)
  })

  it('does not let a watcher that throws keep the others from being told', () => {
    const store = new LoadProgressStore()
    const heard = vi.fn()
    store.onLoadProgress('a.eth', 'https://a.eth', () => { throw new Error('a window is gone') })
    store.onLoadProgress('a.eth', 'https://a.eth', heard)
    expect(() => { store.record('a.eth', 'https://a.eth', loadAt(10)) }).not.toThrow()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('keeps a load that is going however long it takes, and one that ended for a minute', () => {
    const clock = clockOf()
    const store = new LoadProgressStore(clock.read)
    store.record('going.eth', 'https://going.eth', loadAt(10))
    store.record('done.eth', 'https://done.eth', ended(10))
    clock.now += KEPT_AFTER_END_MS - 1
    expect(store.latest('done.eth', 'https://done.eth')?.ended).toBe('loaded')
    clock.now += 1
    expect(store.latest('done.eth', 'https://done.eth')).toBeUndefined()
    clock.now += 60 * KEPT_AFTER_END_MS
    expect(store.latest('going.eth', 'https://going.eth')).toBeDefined()
  })

  it('forgets what ended a minute ago when the next load is recorded, so nothing waits for a reader to free it', () => {
    const clock = clockOf()
    const store = new LoadProgressStore(clock.read)
    store.record('done.eth', 'https://done.eth', ended(10))
    clock.now += KEPT_AFTER_END_MS
    store.record('next.eth', 'https://next.eth', loadAt(20))
    const late = vi.fn()
    store.onLoadProgress('done.eth', 'https://done.eth', late)
    expect(late).not.toHaveBeenCalled()
  })

  it('keeps at most 64 loads, the longest unheard of dropped first', () => {
    const store = new LoadProgressStore()
    for (let index = 0; index < MAX_KEPT_LOADS + 10; index++) store.record(`n${String(index)}.eth`, 'https://p.example', loadAt(index))
    expect(store.latest('n0.eth', 'https://p.example')).toBeUndefined()
    expect(store.latest('n9.eth', 'https://p.example')).toBeUndefined()
    expect(store.latest('n10.eth', 'https://p.example')).toBeDefined()
    expect(store.latest(`n${String(MAX_KEPT_LOADS + 9)}.eth`, 'https://p.example')).toBeDefined()
    store.record('n10.eth', 'https://p.example', loadAt(500))
    store.record('another.eth', 'https://p.example', loadAt(600))
    expect(store.latest('n10.eth', 'https://p.example')).toBeDefined()
    expect(store.latest('n11.eth', 'https://p.example')).toBeUndefined()
  })

  it('keeps the newer load when a message of an older one arrives late, and an ended load when the same one is told again', () => {
    const store = new LoadProgressStore()
    store.record('a.eth', 'https://a.eth', loadAt(50, { steps: [NAME, CONTENT] }))
    store.record('a.eth', 'https://a.eth', loadAt(40))
    expect(store.latest('a.eth', 'https://a.eth')?.startedAt).toBe(50)
    store.record('a.eth', 'https://a.eth', ended(50))
    store.record('a.eth', 'https://a.eth', loadAt(50, { steps: [NAME] }))
    expect(store.latest('a.eth', 'https://a.eth')?.ended).toBe('loaded')
    store.record('a.eth', 'https://a.eth', loadAt(60))
    expect(store.latest('a.eth', 'https://a.eth')?.ended).toBeUndefined()
  })
})

describe('LoadProgressStore: the loads a report tells', () => {
  it('lists the last 20 loads that ended, newest first, and none that is going', () => {
    const store = new LoadProgressStore()
    store.record('going.eth', 'https://going.eth', loadAt(1))
    for (let index = 0; index < REPORTED_LOADS + 5; index++) store.record(`n${String(index)}.eth`, `https://n${String(index)}.eth`, ended(100 + index, index % 2 === 0 ? 'loaded' : 'failed'))
    const readings = store.readings()
    expect(readings).toHaveLength(REPORTED_LOADS)
    expect(readings[0]?.outcome).toBe('loaded')
    expect(readings[1]?.outcome).toBe('failed')
  })

  it('tells one load once, however many times its end is told', () => {
    const store = new LoadProgressStore()
    store.record('a.eth', 'https://a.eth', ended(10))
    store.record('a.eth', 'https://a.eth', ended(10))
    store.record('a.eth', 'https://a.eth', ended(11, 'failed'))
    expect(store.readings().map((reading) => reading.outcome)).toEqual(['failed', 'loaded'])
  })

  it('names the kind of name and never the name: not the host, not the partition, not a line a step said', () => {
    const store = new LoadProgressStore()
    store.record('vitalik.eth', 'https://vitalik.eth', ended(10))
    store.record('bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon', 'https://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon', ended(11))
    const readings = store.readings()
    expect(readings.map((reading) => reading.namespace)).toEqual(['ipfs:', '.eth'])
    const text = JSON.stringify(readings)
    for (const secret of ['vitalik', 'bafybei', 'private', 'page.html', 'Found 2 records', 'Finding where', '120 KB', 'https://']) expect(text).not.toContain(secret)
  })

  it('tells how each step ended and how long it took, and the load in all', () => {
    const store = new LoadProgressStore()
    store.record('vitalik.eth', 'https://vitalik.eth', ended(10))
    expect(store.readings()[0]).toEqual({
      namespace: '.eth',
      outcome: 'loaded',
      ms: 2500,
      steps: [
        { stage: 'name', by: 'ENS', state: 'done', ms: 800 },
        { stage: 'content', by: "Orivon's IPFS node", state: 'done', ms: 1500 },
        { stage: 'page', by: "Orivon's IPFS node", state: 'done', ms: 200 }
      ]
    })
  })

  it('counts a step that was still going when the load ended up to the end of the load', () => {
    const store = new LoadProgressStore()
    const going: LoadStep = { stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content', state: 'running', startedMs: 800 }
    store.record('vitalik.eth', 'https://vitalik.eth', loadAt(10, { steps: [NAME, { ...going }, { ...CONTENT, startedMs: 800, endedMs: 4000 }], ended: 'failed' }))
    expect(store.readings()[0]?.steps.map((step) => step.ms)).toEqual([800, 3200, 3200])
  })

  it('names an installed integration "installed", in its steps and for its namespace', () => {
    const store = new LoadProgressStore()
    const installed: LoadStep = { ...CONTENT, by: "Somebody's gateway for Solana" }
    store.record('name.sol', 'https://name.sol', loadAt(10, { steps: [{ ...NAME, by: 'Solana names, then Mine' }, installed], ended: 'loaded' }))
    store.record('vitalik.eth', 'https://vitalik.eth', loadAt(11, { steps: [{ ...NAME, by: 'ENS, then Somebody' }, { ...CONTENT, by: 'IPFS Mine' }], ended: 'loaded' }))
    const readings = store.readings()
    expect(readings[0]?.steps.map((step) => step.by)).toEqual(['installed', 'installed'])
    expect(readings[1]).toMatchObject({ namespace: 'installed' })
    expect(readings[1]?.steps.map((step) => step.by)).toEqual(['installed', 'installed'])
    expect(JSON.stringify(readings)).not.toMatch(/Solana|Somebody|Mine/)
  })

  it('does not take an installed resolver for a built-in one, whatever it is called', async () => {
    const { installedResolverTitle } = await import('../../../protocols/resolution/records.js')
    const store = new LoadProgressStore()
    store.record('vitalik.eth', 'https://vitalik.eth', loadAt(10, { steps: [{ ...NAME, by: installedResolverTitle('ENS') }, { ...NAME, by: installedResolverTitle('swarm') }], ended: 'loaded' }))
    expect(store.readings()[0]?.steps.map((step) => step.by)).toEqual(['installed', 'installed'])
  })

  it('keeps the words of every built-in resolver and row of the load order', async () => {
    const { BUILTIN_ROW_IDS, rowNameOf } = await import('../../../protocols/resolution/load-order.js')
    const { RESOLVER_TITLES, installedResolverTitle } = await import('../../../protocols/resolution/records.js')
    const store = new LoadProgressStore()
    const names = [...Object.values(RESOLVER_TITLES), ...BUILTIN_ROW_IDS.map((id) => rowNameOf(id))]
    expect(installedResolverTitle('ENS')).not.toBe('ENS')
    names.forEach((by, index) => { store.record(`n${String(index)}.eth`, 'https://p.example', loadAt(index, { steps: [{ ...NAME, by }], ended: 'loaded' })) })
    expect(store.readings().map((reading) => reading.steps[0]?.by).reverse()).toEqual(names)
  })

  it('does not reach a report once its load has been forgotten from the screen, nor drop for the cap on loads kept', () => {
    const store = new LoadProgressStore()
    for (let index = 0; index < MAX_KEPT_LOADS + 10; index++) store.record(`n${String(index)}.eth`, 'https://p.example', ended(index))
    expect(store.readings()).toHaveLength(REPORTED_LOADS)
  })
})
