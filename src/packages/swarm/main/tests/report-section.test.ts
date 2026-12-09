import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SECTION_LIMITS, clearReportSections, packageSections } from '../../../../main/diagnostics/package-sections.js'
import { CHAIN_NAMES, CHAIN_OUTCOMES, reportsOf } from '../../integration/chain-report.js'
import { REFUSALS } from '../../integration/node-broadcast-gate.js'
import type { BroadcastCounts } from '../../integration/node-broadcast-gate.js'
import { SECTION_WORDS, createSwarmSection } from '../report-section.js'
import type { SectionSources } from '../report-section.js'

const NONE: BroadcastCounts = { allowed: 0, refused: Object.fromEntries(REFUSALS.map((reason) => [reason, 0])) as BroadcastCounts['refused'] }

let sources: SectionSources
const section = (): ReturnType<typeof createSwarmSection> => createSwarmSection(sources)

beforeEach(() => {
  clearReportSections()
  sources = { key: () => 'unused', plainLeft: () => false, batch: () => 'none' }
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
    sources = { key: () => 'session', plainLeft: () => true, batch: () => 'waiting' }
    const mine = section()
    mine.install('swarm')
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
    for (const key of ['kept', 'session', 'unused'] as const) {
      for (const batch of ['usable', 'nearly-full', 'nearly-expired', 'waiting', 'full', 'rejected', 'expired', 'none']) {
        sources = { key: () => key, plainLeft: () => true, batch: () => batch }
        const mine = section()
        mine.install('swarm')
        expect(packageSections()['swarm'], `${key} ${batch}`).toMatchObject({ key, storage: { batch } })
      }
    }
  })

  it('drops the calls asked least, never the whole section, when so many ended in so many ways that the section would pass its limit of keys', () => {
    sources = { key: () => 'kept', plainLeft: () => false, batch: () => 'usable' }
    const mine = section()
    mine.install('swarm')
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
})
