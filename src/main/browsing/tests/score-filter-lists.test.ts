import { describe, expect, it } from 'vitest'
import type { ScoreSource } from '../../../trust/score-mix.js'
import { LIST_KEPT_MS, RETRY_AFTER_MS, createScoreFilterLists } from '../score-filter-lists.js'
import type { FetchedJson } from '../score-provider-client.js'

const provider = (n: number): ScoreSource => ({ id: `p${String(n)}`, name: `Provider ${String(n)}`, address: `https://p${String(n)}.example/score` })
const description = { standard: 'orivon-web3-score/1', name: 'A provider', bucketHexChars: 2 }
const list = (...hosts: string[]): unknown => ({ standard: 'orivon-web3-score/1', subject: 'filters', updated: '2026-10-20', rules: hosts.map((value) => ({ match: 'host-suffix', value, kind: 'tracker' })) })
const filtersOf = (source: ScoreSource): string => `${source.address}/filters.json`
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })

/** Providers that answer from `files` by address; any other address is missing. Counts what was asked. */
function rig (initial: ScoreSource[], files: Map<string, FetchedJson>) {
  let sources = initial
  let off = new Set<string>()
  let time = 1_000_000
  const asked: string[] = []
  const logged: string[] = []
  for (const source of initial) files.set(`${source.address}/provider.json`, ok(description))
  const lists = createScoreFilterLists({
    sources: () => sources,
    off: () => off,
    isDevEthName: () => false,
    fetchJson: async (url) => {
      asked.push(url)
      return files.get(url) ?? { kind: 'missing' }
    },
    now: () => time,
    log: (line) => { logged.push(line) }
  })
  return {
    lists,
    asked,
    logged,
    files,
    setSources: (next: ScoreSource[]) => { sources = next; for (const source of next) if (!files.has(`${source.address}/provider.json`)) files.set(`${source.address}/provider.json`, ok(description)) },
    setOff: (...ids: string[]) => { off = new Set(ids) },
    later: (ms: number) => { time += ms },
    filterAsks: () => asked.filter((url) => url.endsWith('/filters.json'))
  }
}

describe('createScoreFilterLists: reading a provider\'s list', () => {
  it('fetches the list under the provider\'s address, holds it and blocks by it', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    await r.lists.refresh()
    expect(r.asked).toEqual([`${a.address}/provider.json`, filtersOf(a)])
    expect(r.lists.status('p1')).toEqual({ kind: 'held', rules: 1, updated: '2026-10-20' })
    expect(r.lists.matcher()('https://x.tracker.example/p.gif')?.kind).toBe('tracker')
    expect(r.lists.matcher()('https://fine.example/')).toBeUndefined()
    expect(r.lists.inUse()).toBe(true)
  })

  it('reads the list of a provider typed as its name from the folder web3-score-manager publishes in', async () => {
    const typed: ScoreSource = { id: 'p1', name: 'Provider 1', address: 'https://p1.example' }
    const files = new Map<string, FetchedJson>([['https://p1.example/score/provider.json', ok(description)], ['https://p1.example/score/filters.json', ok(list('tracker.example'))]])
    const r = rig([typed], files)
    r.files.delete('https://p1.example/provider.json')
    await r.lists.refresh()
    expect(r.lists.status('p1')).toMatchObject({ kind: 'held' })
  })

  it('holds no list for a provider that publishes none, and blocks nothing', async () => {
    const r = rig([provider(1)], new Map())
    await r.lists.refresh()
    expect(r.lists.status('p1')).toEqual({ kind: 'none' })
    expect(r.lists.inUse()).toBe(false)
    expect(r.lists.matcher()('https://tracker.example/')).toBeUndefined()
  })

  it('uses none of a file that breaks the standard, and says why', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok({ ...(list('tracker.example') as object), updated: 'yesterday' })]]))
    await r.lists.refresh()
    expect(r.lists.status('p1')).toMatchObject({ kind: 'unusable', reason: expect.stringContaining('filters.json') })
    expect(r.lists.inUse()).toBe(false)
  })

  it('joins the lists of every provider that is on', async () => {
    const [a, b] = [provider(1), provider(2)] as [ScoreSource, ScoreSource]
    const r = rig([a, b], new Map([[filtersOf(a), ok(list('one.example'))], [filtersOf(b), ok(list('two.example'))]]))
    await r.lists.refresh()
    const match = r.lists.matcher()
    expect(match('https://one.example/x')?.kind).toBe('tracker')
    expect(match('https://two.example/x')?.kind).toBe('tracker')
  })

  it('asks a provider once when it is asked twice at the same time', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    await Promise.all([r.lists.refresh(), r.lists.refresh()])
    expect(r.filterAsks()).toHaveLength(1)
  })
})

describe('createScoreFilterLists: the per-provider switch', () => {
  it('does not ask a provider whose block list is off, nor match by one it held before', async () => {
    const [a, b] = [provider(1), provider(2)] as [ScoreSource, ScoreSource]
    const r = rig([a, b], new Map([[filtersOf(a), ok(list('one.example'))], [filtersOf(b), ok(list('two.example'))]]))
    r.setOff('p2')
    await r.lists.refresh()
    expect(r.filterAsks()).toEqual([filtersOf(a)])
    expect(r.lists.matcher()('https://two.example/x')).toBeUndefined()
    expect(r.lists.matcher()('https://one.example/x')).toBeDefined()
  })

  it('stops matching by a list the moment its switch goes off, and asks for it when the switch goes on', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    await r.lists.refresh()
    r.setOff('p1')
    r.lists.changed()
    expect(r.lists.matcher()('https://tracker.example/')).toBeUndefined()
    expect(r.lists.inUse()).toBe(false)
    r.setOff()
    r.lists.changed()
    expect(r.lists.matcher()('https://tracker.example/')).toBeDefined()
    expect(r.filterAsks()).toHaveLength(1)
  })

  it('asks for a list that was never asked for once its switch is on', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    r.setOff('p1')
    await r.lists.refresh()
    expect(r.asked).toEqual([])
    r.setOff()
    await r.lists.refresh()
    expect(r.lists.matcher()('https://tracker.example/')).toBeDefined()
  })

  it('drops the list of a provider that is no longer on', async () => {
    const [a, b] = [provider(1), provider(2)] as [ScoreSource, ScoreSource]
    const r = rig([a, b], new Map([[filtersOf(a), ok(list('one.example'))], [filtersOf(b), ok(list('two.example'))]]))
    await r.lists.refresh()
    r.setSources([b])
    await r.lists.refresh()
    expect(r.lists.status('p1')).toBeUndefined()
    expect(r.lists.matcher()('https://one.example/x')).toBeUndefined()
    expect(r.lists.matcher()('https://two.example/x')).toBeDefined()
  })

  it('reads the list of a provider again when its address changes', async () => {
    const a = provider(1)
    const moved: ScoreSource = { ...a, address: 'https://moved.example/score' }
    const r = rig([a], new Map([[filtersOf(a), ok(list('one.example'))], [filtersOf(moved), ok(list('two.example'))]]))
    await r.lists.refresh()
    r.setSources([moved])
    r.lists.changed()
    await r.lists.refresh()
    expect(r.lists.matcher()('https://one.example/x')).toBeUndefined()
    expect(r.lists.matcher()('https://two.example/x')).toBeDefined()
  })
})

describe('createScoreFilterLists: once a day', () => {
  it('asks again after a day and not before', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    await r.lists.refresh()
    r.later(LIST_KEPT_MS - 1)
    await r.lists.refresh()
    expect(r.filterAsks()).toHaveLength(1)
    r.files.set(filtersOf(a), ok(list('tracker.example', 'more.example')))
    r.later(1)
    await r.lists.refresh()
    expect(r.filterAsks()).toHaveLength(2)
    expect(r.lists.status('p1')).toMatchObject({ kind: 'held', rules: 2 })
  })

  it('keeps matching by the last list when the provider cannot be asked, and asks again soon', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    await r.lists.refresh()
    r.files.set(filtersOf(a), { kind: 'failed', reason: 'down', transient: true })
    r.later(LIST_KEPT_MS)
    await r.lists.refresh()
    expect(r.lists.status('p1')).toEqual({ kind: 'unreachable', reason: 'down' })
    expect(r.lists.matcher()('https://tracker.example/')).toBeDefined()
    r.later(RETRY_AFTER_MS - 1)
    await r.lists.refresh()
    expect(r.filterAsks()).toHaveLength(2)
    r.files.set(filtersOf(a), ok(list('other.example')))
    r.later(1)
    await r.lists.refresh()
    expect(r.lists.status('p1')).toMatchObject({ kind: 'held' })
    expect(r.lists.matcher()('https://tracker.example/')).toBeUndefined()
    expect(r.lists.matcher()('https://other.example/')).toBeDefined()
  })

  it('keeps the last list when the provider replaces it with a file that breaks the standard', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    await r.lists.refresh()
    r.files.set(filtersOf(a), ok({ ...(list('other.example') as object), updated: 'yesterday' }))
    r.later(LIST_KEPT_MS)
    await r.lists.refresh()
    expect(r.lists.status('p1')).toMatchObject({ kind: 'unusable' })
    expect(r.lists.matcher()('https://tracker.example/')).toBeDefined()
    expect(r.lists.matcher()('https://other.example/')).toBeUndefined()
  })

  it('asks again after a day, not after a quarter hour, when a failure will not change on a retry', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), { kind: 'failed', reason: 'is larger than 1 MiB.' }]]))
    await r.lists.refresh()
    expect(r.lists.status('p1')).toMatchObject({ kind: 'unreachable' })
    r.later(RETRY_AFTER_MS)
    await r.lists.refresh()
    expect(r.filterAsks()).toHaveLength(1)
    r.later(LIST_KEPT_MS - RETRY_AFTER_MS)
    await r.lists.refresh()
    expect(r.filterAsks()).toHaveLength(2)
  })

  it('drops the last list when the provider says it now publishes none', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    await r.lists.refresh()
    r.files.delete(filtersOf(a))
    r.later(LIST_KEPT_MS)
    await r.lists.refresh()
    expect(r.lists.status('p1')).toEqual({ kind: 'none' })
    expect(r.lists.matcher()('https://tracker.example/')).toBeUndefined()
  })

  it('does not ask a provider whose description cannot be read for a list, and keeps no list for it', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map())
    r.files.set(`${a.address}/provider.json`, { kind: 'failed', reason: 'down', transient: true })
    await r.lists.refresh()
    expect(r.filterAsks()).toEqual([])
    expect(r.lists.status('p1')).toMatchObject({ kind: 'unreachable' })
  })
})

describe('createScoreFilterLists: telling the gate', () => {
  it('tells its listeners when a list is read and when a change is announced, and not after they stop', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    let told = 0
    const stop = r.lists.onChange(() => { told += 1 })
    await r.lists.refresh()
    expect(told).toBe(1)
    r.lists.changed()
    expect(told).toBe(2)
    stop()
    r.lists.changed()
    expect(told).toBe(2)
  })

  it('makes the matcher once between changes', async () => {
    const [a] = [provider(1)] as [ScoreSource]
    const r = rig([a], new Map([[filtersOf(a), ok(list('tracker.example'))]]))
    await r.lists.refresh()
    expect(r.lists.matcher()).toBe(r.lists.matcher())
  })

  it('writes down what it read and what it could not, for a report', async () => {
    const [a, b] = [provider(1), provider(2)] as [ScoreSource, ScoreSource]
    const r = rig([a, b], new Map([[filtersOf(a), ok(list('tracker.example'))], [filtersOf(b), { kind: 'failed', reason: 'down' }]]))
    await r.lists.refresh()
    expect(r.logged).toEqual(expect.arrayContaining([
      '[score-filters] Provider 1: a block list of 1 rules, updated 2026-10-20',
      '[score-filters] Provider 2: unreachable, down'
    ]))
  })
})
