import { describe, expect, it } from 'vitest'
import type { ScoreSource } from '../../../trust/score-mix.js'
import { MARKS_KEPT_MS, MARKS_RETRY_AFTER_MS, createProviderMarksLists } from '../provider-marks-lists.js'
import type { FetchedJson } from '../score-provider-client.js'

const provider = (n: number): ScoreSource => ({ id: `p${String(n)}`, name: `Provider ${String(n)}`, address: `https://p${String(n)}.example/score` })
const description = { standard: 'orivon-web3-score/1', name: 'A provider', bucketHexChars: 2 }
const web3Mark = { id: 'web3', label: 'Web3', tone: '#16a34a', ink: { light: '#14532d', dark: '#bbf7d0' }, restyles: 'web3' }
const audited = { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' } }
const file = (...marks: unknown[]): unknown => ({ standard: 'orivon-web3-score/1', subject: 'marks', updated: '2026-11-05', marks })
const marksOf = (source: ScoreSource): string => `${source.address}/marks.json`
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })

/** Providers that answer from `files` by address; any other address is missing. Counts what was asked. */
function rig (initial: ScoreSource[], files: Map<string, FetchedJson>) {
  let sources = initial
  let time = 1_000_000
  const asked: string[] = []
  const logged: string[] = []
  for (const source of initial) files.set(`${source.address}/provider.json`, ok(description))
  const lists = createProviderMarksLists({
    sources: () => sources,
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
    later: (ms: number) => { time += ms },
    markAsks: () => asked.filter((url) => url.endsWith('/marks.json'))
  }
}

describe('createProviderMarksLists: reading a provider\'s marks', () => {
  it('fetches the file under the provider\'s address, holds the set and hands it out', async () => {
    const a = provider(1)
    const r = rig([a], new Map([[marksOf(a), ok(file(web3Mark, audited))]]))
    r.lists.start()
    await r.lists.refresh()
    expect(r.asked.slice(0, 2)).toEqual([`${a.address}/provider.json`, marksOf(a)])
    expect(r.lists.status(a.address)).toEqual({ kind: 'held', marks: 2, undrawn: 0, updated: '2026-11-05' })
    expect(r.lists.lookup(a.address).pending).toBe(false)
    expect(r.lists.lookup(a.address).marks?.marks.map((m) => m.id)).toEqual(['web3', 'audited'])
  })

  it('counts, and says in the log, the marks it will not draw: ink that does not read, and not a restyle that names its grade in its own word', async () => {
    const a = provider(1)
    const legacy = { ...web3Mark, id: 'web2', label: 'Legacy', restyles: 'web2' }
    const faint = { ...audited, id: 'faint', ink: { light: '#e0e0e0', dark: '#2a2a2a' }, tone: '#d0d0d0' }
    const r = rig([a], new Map([[marksOf(a), ok(file(web3Mark, legacy, faint, audited))]]))
    r.lists.start()
    await r.lists.refresh()
    expect(r.lists.status(a.address)).toEqual({ kind: 'held', marks: 4, undrawn: 1, updated: '2026-11-05' })
    expect(r.logged).toContain('[score-marks] Provider 1: 4 marks, 1 not drawn, updated 2026-11-05')
  })

  it('reads the marks of a provider typed as its name from the folder web3-score-manager publishes in', async () => {
    const typed: ScoreSource = { id: 'p1', name: 'Provider 1', address: 'https://p1.example' }
    const files = new Map<string, FetchedJson>([['https://p1.example/score/provider.json', ok(description)], ['https://p1.example/score/marks.json', ok(file(audited))]])
    const r = rig([typed], files)
    r.files.delete('https://p1.example/provider.json')
    r.lists.start()
    await r.lists.refresh()
    expect(r.lists.status(typed.address)).toMatchObject({ kind: 'held' })
  })

  it('holds none for a provider that publishes none: its verdicts are drawn with Orivon\'s marks', async () => {
    const a = provider(1)
    const r = rig([a], new Map())
    r.lists.start()
    await r.lists.refresh()
    expect(r.lists.status(a.address)).toEqual({ kind: 'none' })
    expect(r.lists.lookup(a.address)).toEqual({ marks: undefined, pending: false })
  })

  it('uses none of a file that breaks the standard, says why, and keeps the last good set', async () => {
    const a = provider(1)
    const r = rig([a], new Map([[marksOf(a), ok(file(audited))]]))
    r.lists.start()
    await r.lists.refresh()
    r.files.set(marksOf(a), ok(file({ ...audited, tone: 'red' })))
    r.later(MARKS_KEPT_MS)
    await r.lists.refresh()
    expect(r.lists.status(a.address)).toMatchObject({ kind: 'unusable', reason: expect.stringContaining('marks.json') })
    expect(r.lists.lookup(a.address).marks?.marks.map((m) => m.id)).toEqual(['audited'])
  })

  it('keeps the last set while the provider cannot be asked, and asks again soon', async () => {
    const a = provider(1)
    const r = rig([a], new Map([[marksOf(a), ok(file(audited))]]))
    r.lists.start()
    await r.lists.refresh()
    r.files.set(marksOf(a), { kind: 'failed', reason: 'nothing arrived', transient: true })
    r.later(MARKS_KEPT_MS)
    await r.lists.refresh()
    expect(r.lists.status(a.address)).toEqual({ kind: 'unreachable', reason: 'nothing arrived' })
    expect(r.lists.lookup(a.address).marks?.marks).toHaveLength(1)
    const before = r.markAsks().length
    r.later(MARKS_RETRY_AFTER_MS - 1)
    await r.lists.refresh()
    expect(r.markAsks()).toHaveLength(before)
    r.later(1)
    await r.lists.refresh()
    expect(r.markAsks()).toHaveLength(before + 1)
  })

  it('forgets the set when the provider publishes none any more (404 is "none")', async () => {
    const a = provider(1)
    const r = rig([a], new Map([[marksOf(a), ok(file(audited))]]))
    r.lists.start()
    await r.lists.refresh()
    r.files.delete(marksOf(a))
    r.later(MARKS_KEPT_MS)
    await r.lists.refresh()
    expect(r.lists.lookup(a.address).marks).toBeUndefined()
  })
})

describe('createProviderMarksLists: when it asks', () => {
  it('asks nobody before the browser has begun to, and draws with Orivon\'s marks', async () => {
    const a = provider(1)
    const r = rig([a], new Map([[marksOf(a), ok(file(audited))]]))
    expect(r.lists.lookup(a.address)).toEqual({ marks: undefined, pending: false })
    await r.lists.refresh()
    expect(r.asked.filter((url) => url.endsWith('/marks.json'))).toHaveLength(1)
  })

  it('asks a provider the first time a verdict of it is drawn, and says pending until it answers', async () => {
    const a = provider(1)
    const r = rig([a], new Map([[marksOf(a), ok(file(audited))]]))
    r.lists.start()
    await r.lists.refresh()
    const b = provider(2)
    r.files.set(marksOf(b), ok(file(web3Mark)))
    r.setSources([a, b])
    const first = r.lists.lookup(b.address)
    expect(first).toEqual({ marks: undefined, pending: true })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(r.lists.lookup(b.address).pending).toBe(false)
    expect(r.lists.lookup(b.address).marks?.marks[0]?.id).toBe('web3')
  })

  it('does not ask for the marks of an address that is not a provider the person has on', async () => {
    const a = provider(1)
    const r = rig([a], new Map())
    r.lists.start()
    await r.lists.refresh()
    const before = r.asked.length
    expect(r.lists.lookup('https://other.example/score')).toEqual({ marks: undefined, pending: false })
    expect(r.asked).toHaveLength(before)
  })

  it('asks once for two verdicts drawn at the same time', async () => {
    const a = provider(1)
    const r = rig([a], new Map([[marksOf(a), ok(file(audited))]]))
    r.lists.start()
    r.setSources([a])
    r.lists.lookup(a.address)
    r.lists.lookup(a.address)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await r.lists.refresh()
    expect(r.markAsks()).toHaveLength(1)
  })

  it('drops the set of a provider that is turned off, and tells the listeners', async () => {
    const a = provider(1)
    const r = rig([a], new Map([[marksOf(a), ok(file(audited))]]))
    r.lists.start()
    await r.lists.refresh()
    let told = 0
    r.lists.onChange(() => { told += 1 })
    r.setSources([])
    r.lists.changed()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(told).toBeGreaterThan(0)
    expect(r.lists.status(a.address)).toBeUndefined()
  })
})

describe('createProviderMarksLists: asking never throws', () => {
  it('logs a fetch that throws and holds nothing', async () => {
    const a = provider(1)
    const logged: string[] = []
    const lists = createProviderMarksLists({ sources: () => [a], isDevEthName: () => false, fetchJson: async () => { throw new Error('boom') }, log: (line) => { logged.push(line) } })
    lists.start()
    await expect(lists.refresh()).resolves.toBeUndefined()
    expect(logged.join('\n')).toContain('boom')
    expect(lists.lookup(a.address).marks).toBeUndefined()
  })
})
