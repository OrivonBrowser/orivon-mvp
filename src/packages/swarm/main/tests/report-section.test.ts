import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SECTION_LIMITS, clearReportSections, packageSections } from '../../../../main/diagnostics/package-sections.js'
import { CHAIN_NAMES, CHAIN_OUTCOMES, keyReportOf, reportsOf } from '../../integration/chain-report.js'
import { REFUSALS } from '../../integration/node-broadcast-gate.js'
import type { BroadcastCounts } from '../../integration/node-broadcast-gate.js'
import { SECTION_WORDS, createSwarmSection } from '../report-section.js'
import type { SectionSources } from '../report-section.js'

const NONE: BroadcastCounts = { allowed: 0, refused: Object.fromEntries(REFUSALS.map((reason) => [reason, 0])) as BroadcastCounts['refused'] }

let sources: SectionSources
const section = (): ReturnType<typeof createSwarmSection> => createSwarmSection(sources)

beforeEach(() => {
  clearReportSections()
  sources = { plainLeft: () => false, batch: () => 'none' }
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

describe('the Swarm package\'s section of the bug report', () => {
  it('says nothing has asked the node when nothing has: the key unused, no call counted, no transaction decided, no batch', () => {
    const mine = section()
    expect(mine.install('swarm')).toBe(true)
    expect(packageSections()['swarm']).toEqual({ key: 'unused', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { batch: 'none' } })
  })

  it('states where the key stands, whether a plain key of an earlier version is still kept, how the chain calls ended and how the broadcasts were decided', () => {
    sources = { plainLeft: () => true, batch: () => 'waiting' }
    const mine = section()
    mine.install('swarm')
    mine.take(keyReportOf('session'))
    for (const report of reportsOf({ blockNumber: { ok: 3, timeout: 1 } }, { allowed: 2, refused: { ...NONE.refused, 'other-contract': 1, value: 3 } })) mine.take(report)
    const stated = packageSections()['swarm']
    expect(stated).toEqual({ key: 'session', plainLeft: true, chainCalls: { blockNumber: { ok: 3, timeout: 1 } }, broadcasts: { allowed: 2, refused: { 'other-contract': 1, value: 3 } }, storage: { batch: 'waiting' } })
    expect(Object.keys(stated ?? {})).toEqual(['key', 'plainLeft', 'chainCalls', 'broadcasts', 'storage'])
  })

  it('leaves out a refusal reason that never happened, as it leaves out a function the node never called', () => {
    const mine = section()
    mine.install('swarm')
    mine.take({ 'gate.allowed': 1, 'gate.refused.replay': 2, 'gate.refused.value': 0, 'gate.refused.no-purchase': 0 })
    mine.take({ 'chain.fn': 'getLogs' })
    const stated = packageSections()['swarm']
    expect(stated?.['broadcasts']).toEqual({ allowed: 1, refused: {} })
    expect(stated?.['chainCalls']).toEqual({})
  })

  it('takes a count again whole, so the newest report of a function is the one that stands', () => {
    const mine = section()
    mine.take({ 'chain.fn': 'blockNumber', 'chain.ok': 1 })
    mine.take({ 'chain.fn': 'blockNumber', 'chain.ok': 5, 'chain.timeout': 2 })
    expect(mine.read()['chainCalls']).toEqual({ blockNumber: { ok: 5, timeout: 2 } })
  })

  it('copies what the node counted, so a later report does not change a section already read', () => {
    const mine = section()
    mine.take({ 'chain.fn': 'blockNumber', 'chain.ok': 1 })
    const read = mine.read()
    mine.take({ 'chain.fn': 'blockNumber', 'chain.ok': 99 })
    expect(read['chainCalls']).toEqual({ blockNumber: { ok: 1 } })
  })

  it('holds no word the report would refuse, and nothing a wider report adds', () => {
    const mine = section()
    mine.install('swarm')
    mine.take({ 'chain.fn': 'blockNumber', 'chain.ok': 3, address: '0x52908400098527886e0f7030069857d2e4169ee7', password: 'a'.repeat(48), 'chain.0x5290': 9 })
    mine.take({ 'chain.fn': '0x52908400098527886e0f7030069857d2e4169ee7', 'chain.ok': 1 })
    mine.take({ 'gate.allowed': 2, 'gate.refused.value': 3, amount: 123, 'gate.refused.0xcdcd': 4 })
    const stated = packageSections()['swarm']
    expect(stated).toEqual({ key: 'unused', plainLeft: false, chainCalls: { blockNumber: { ok: 3 } }, broadcasts: { allowed: 2, refused: { value: 3 } }, storage: { batch: 'none' } })
    expect(JSON.stringify(stated)).not.toMatch(/0x5290|aaaaaaaa|cdcd|123/)
  })

  it('declares every key and every word the section can hold, each a plain word, so the report never leaves it out for a word of its own', () => {
    expect(SECTION_WORDS.every((word) => /^[A-Za-z0-9_-]{1,32}$/.test(word))).toBe(true)
    for (const key of ['unused', 'kept', 'session'] as const) {
      for (const batch of ['usable', 'nearly-full', 'nearly-expired', 'waiting', 'full', 'rejected', 'expired', 'none']) {
        sources = { plainLeft: () => true, batch: () => batch }
        clearReportSections()
        const mine = section()
        mine.install('swarm')
        if (key !== 'unused') mine.take(keyReportOf(key))
        expect(packageSections()['swarm'], `${key} ${batch}`).toMatchObject({ key, storage: { batch } })
      }
    }
  })

  it('takes the key\'s state from the page\'s word and keeps it until the page tells another, whatever counts come between', () => {
    const mine = section()
    mine.take(keyReportOf('kept'))
    mine.take({ 'chain.fn': 'blockNumber', 'chain.ok': 1, 'chain.page': 5 })
    expect(mine.read()['key']).toBe('kept')
    mine.take(keyReportOf('session'))
    expect(mine.read()['key']).toBe('session')
    mine.take({ 'node.key': 'unused' })
    mine.take({ 'node.key': 'password' })
    expect(mine.read()['key']).toBe('session')
  })

  it('drops the calls asked least, never the whole section, when so many ended in so many ways that the section would pass its limit of keys', () => {
    sources = { plainLeft: () => false, batch: () => 'usable' }
    const mine = section()
    mine.install('swarm')
    mine.take(keyReportOf('kept'))
    const everything = Object.fromEntries(CHAIN_NAMES.map((fn, at) => [fn, Object.fromEntries(CHAIN_OUTCOMES.map((outcome) => [outcome, at + 1]))]))
    for (const report of reportsOf(everything, { allowed: 0, refused: Object.fromEntries(REFUSALS.map((reason) => [reason, 1])) as BroadcastCounts['refused'] })) mine.take(report)
    const stated = packageSections()['swarm']
    expect(stated).toBeDefined()
    const calls = stated?.['chainCalls'] as Record<string, unknown>
    expect(Object.keys(calls).length).toBeLessThan(CHAIN_NAMES.length)
    expect(Object.keys(calls)).toContain(CHAIN_NAMES.at(-1))
    expect(stated?.['broadcasts']).toEqual({ allowed: 0, refused: Object.fromEntries(REFUSALS.map((reason) => [reason, 1])) })
    const keys = (value: unknown): number => typeof value === 'object' && value !== null ? Object.entries(value).reduce((sum, [, entry]) => sum + 1 + keys(entry), 0) : 0
    expect(keys(stated)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
  })

  it('never drops a transaction sent or a call refused for being the rarest, only the others, rarest first', () => {
    const mine = section()
    mine.install('swarm')
    const rest = CHAIN_NAMES.filter((fn) => fn !== 'sendRawTransaction' && fn !== 'other')
    const everything = Object.fromEntries(CHAIN_NAMES.map((fn) => [fn, Object.fromEntries(CHAIN_OUTCOMES.map((outcome) => [outcome, fn === 'sendRawTransaction' || fn === 'other' ? 1 : 100 + rest.indexOf(fn)]))]))
    for (const report of reportsOf(everything, { allowed: 0, refused: Object.fromEntries(REFUSALS.map((reason) => [reason, 1])) as BroadcastCounts['refused'] })) mine.take(report)
    const calls = packageSections()['swarm']?.['chainCalls'] as Record<string, unknown>
    expect(Object.keys(calls)).toEqual(expect.arrayContaining(['sendRawTransaction', 'other']))
    expect(Object.keys(calls).length).toBeLessThan(CHAIN_NAMES.length)
    const dropped = rest.filter((fn) => !(fn in calls))
    const kept = rest.filter((fn) => fn in calls)
    expect(dropped.length).toBeGreaterThan(0)
    expect(Math.max(...dropped.map((fn) => rest.indexOf(fn)))).toBeLessThan(Math.min(...kept.map((fn) => rest.indexOf(fn))))
  })
})

describe('the section across loads of the node\'s page', () => {
  const PAGE_ONE = 1_700_000_000_000
  const PAGE_TWO = 1_700_000_900_000

  it('adds up the loads: a page that loads again counts from none, and the section keeps what the one before counted', () => {
    const mine = section()
    mine.install('swarm')
    const first = { ...NONE.refused, 'no-purchase': 3 }
    for (const report of reportsOf({ getLogs: { timeout: 500 }, blockNumber: { ok: 900 } }, { allowed: 0, refused: first }, PAGE_ONE)) mine.take(report)
    expect(mine.read()['chainCalls']).toEqual({ blockNumber: { ok: 900 }, getLogs: { timeout: 500 } })
    for (const report of reportsOf({ blockNumber: { ok: 3 } }, NONE, PAGE_TWO)) mine.take(report)
    expect(mine.read()['chainCalls']).toEqual({ blockNumber: { ok: 903 }, getLogs: { timeout: 500 } })
    expect(mine.read()['broadcasts']).toEqual({ allowed: 0, refused: { 'no-purchase': 3 } })
    for (const report of reportsOf({ blockNumber: { ok: 3 } }, { allowed: 0, refused: { ...NONE.refused, 'no-purchase': 1 } }, PAGE_TWO)) mine.take(report)
    expect(mine.read()['broadcasts']).toEqual({ allowed: 0, refused: { 'no-purchase': 4 } })
    for (const report of reportsOf({ blockNumber: { ok: 7, timeout: 1 } }, { allowed: 0, refused: { ...NONE.refused, 'no-purchase': 2 } }, PAGE_TWO)) mine.take(report)
    expect(mine.read()['chainCalls']).toEqual({ blockNumber: { ok: 907, timeout: 1 }, getLogs: { timeout: 500 } })
    expect(mine.read()['broadcasts']).toEqual({ allowed: 0, refused: { 'no-purchase': 5 } })
  })

  it('adds up three loads, a count of the same outcome across them, and the gate\'s passes with its refusals', () => {
    const mine = section()
    for (const [load, ok, allowed] of [[PAGE_ONE, 10, 1], [PAGE_TWO, 20, 2], [PAGE_TWO + 1, 30, 3]] as const) {
      for (const report of reportsOf({ blockNumber: { ok } }, { allowed, refused: { ...NONE.refused, value: allowed } }, load)) mine.take(report)
    }
    expect(mine.read()['chainCalls']).toEqual({ blockNumber: { ok: 60 } })
    expect(mine.read()['broadcasts']).toEqual({ allowed: 6, refused: { value: 6 } })
  })

  it('states the stamp nowhere in the section, and counts the reports of a page that stamps nothing as one load', () => {
    const mine = section()
    mine.install('swarm')
    mine.take({ 'chain.fn': 'blockNumber', 'chain.ok': 1 })
    mine.take({ 'chain.fn': 'blockNumber', 'chain.ok': 4 })
    expect(mine.read()['chainCalls']).toEqual({ blockNumber: { ok: 4 } })
    for (const report of reportsOf({ getLogs: { ok: 1 } }, NONE, PAGE_ONE)) mine.take(report)
    expect(JSON.stringify(packageSections()['swarm'])).not.toContain(String(PAGE_ONE))
    expect(mine.read()['chainCalls']).toEqual({ blockNumber: { ok: 4 }, getLogs: { ok: 1 } })
  })

  it('keeps the key\'s state across a load of the page that has not started the node yet', () => {
    const mine = section()
    mine.take(keyReportOf('kept'))
    for (const report of reportsOf({ blockNumber: { ok: 1 } }, NONE, PAGE_ONE)) mine.take(report)
    for (const report of reportsOf({ blockNumber: { ok: 1 } }, NONE, PAGE_TWO)) mine.take(report)
    expect(mine.read()['key']).toBe('kept')
  })

  it('copies the counts it folded, so a later report does not change a section already read', () => {
    const mine = section()
    for (const report of reportsOf({ blockNumber: { ok: 1 } }, NONE, PAGE_ONE)) mine.take(report)
    for (const report of reportsOf({ blockNumber: { ok: 1 } }, NONE, PAGE_TWO)) mine.take(report)
    const read = mine.read()
    for (const report of reportsOf({ blockNumber: { ok: 9 } }, NONE, PAGE_TWO)) mine.take(report)
    expect(read['chainCalls']).toEqual({ blockNumber: { ok: 2 } })
  })

  it('states where the node\'s API port stands at the broker in the closed words, and nothing while the broker says nothing or what it reads from throws', () => {
    section().install('swarm')
    expect(packageSections()['swarm']).not.toHaveProperty('apiPort')
    let word: 'held' | 'taken' | 'not-held' | undefined = 'taken'
    sources = { plainLeft: () => false, batch: () => 'none', apiPort: () => word }
    clearReportSections()
    section().install('swarm')
    expect(packageSections()['swarm']).toMatchObject({ apiPort: 'taken' })
    word = 'held'
    expect(packageSections()['swarm']).toMatchObject({ apiPort: 'held' })
    word = 'not-held'
    expect(packageSections()['swarm']).toMatchObject({ apiPort: 'not-held' })
    word = undefined
    expect(packageSections()['swarm']).not.toHaveProperty('apiPort')
    sources = { plainLeft: () => false, batch: () => 'none', apiPort: () => { throw new Error('no broker') } }
    clearReportSections()
    section().install('swarm')
    expect(packageSections()['swarm']).toMatchObject({ key: 'unused' })
    expect(packageSections()['swarm']).not.toHaveProperty('apiPort')
    expect(SECTION_WORDS).toEqual(expect.arrayContaining(['apiPort', 'held', 'taken', 'not-held']))
  })
})
