import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ProviderMark, ProviderMarks } from '../../../trust/provider-marks.js'
import { NO_MARKS } from '../../../trust/provider-marks.js'
import type { MarksLookup } from '../../../trust/provider-marks.js'
import type { IntegrationJudgement } from '../integration-verdicts.js'
import { integrationMarkFacts, integrationMarkOf, withMarks } from '../integration-marks.js'
import type { PageList, PageRow } from '../page-rows.js'

const ATTILA = 'https://attila.example/score'
const KANN = 'https://kann.example/score'

const mark = (id: string, label: string, restyles: ProviderMark['restyles']): ProviderMark => ({ id, label, tone: '#7c3aed', ink: { light: '#4c1d95', dark: '#ddd6fe' }, icon: undefined, note: undefined, restyles, readable: true })
const set = (...marks: ProviderMark[]): ProviderMarks => ({ updated: '2026-11-05', marks })
const MARKS = new Map<string, MarksLookup>([
  [ATTILA, { marks: set(mark('web3', 'Trusted', 'web3'), mark('audited', 'Audited', undefined)), pending: false }],
  [KANN, { marks: set(mark('web3', 'Kann3', 'web3')), pending: false }]
])
const marksFor = (address: string): MarksLookup => MARKS.get(address) ?? NO_MARKS

const judged = (level: number, extra: Partial<Extract<IntegrationJudgement, { kind: 'judged' }>> = {}): IntegrationJudgement => ({ kind: 'judged', level, by: 'Attila', address: ATTILA, warnings: [], security: null, ...extra })

describe('integrationMarkOf: the mark one judgement earns', () => {
  it.each([[1], [2], [3], [4]] as const)('is the level the provider gave, %s, named after the provider', (level) => {
    expect(integrationMarkOf(judged(level, { address: 'https://none.example' }), marksFor)).toEqual({ level, by: 'Attila' })
  })

  it('is Web? with the reason when no provider judged it, and never draws a look', () => {
    for (const why of ['asking', 'no-score', 'no-answer', 'no-provider', 'no-identity'] as const) {
      expect(integrationMarkOf({ kind: 'none', why }, marksFor)).toEqual({ level: null, why })
    }
  })

  it('keeps the red "!" of a warning on Web? while the first provider has yet to answer', () => {
    expect(integrationMarkOf({ kind: 'none', why: 'asking', warnings: [{ by: 'Kann', kind: 'malware' }] }, marksFor)).toEqual({ level: null, why: 'asking', warning: 'Warning: malware (Kann)' })
    expect(integrationMarkOf({ kind: 'none', why: 'asking', warnings: [] }, marksFor)).toEqual({ level: null, why: 'asking' })
  })

  it('is Web? for a level the scale does not hold, rather than a grade nobody gave', () => {
    expect(integrationMarkOf(judged(7), marksFor)).toEqual({ level: null, why: 'no-score' })
  })

  it('wears the restyle of the provider that gave the level, and the mark its evaluation names, from that provider\'s own marks', () => {
    const found = integrationMarkOf(judged(4, { mark: 'audited' }), marksFor)
    expect(found.look?.graded?.label).toBe('Trusted')
    expect(found.look?.added?.label).toBe('Audited')
    expect(found.look?.by).toBe('Attila')
    expect(found.look?.level).toBe(4)
  })

  it('never wears another provider\'s marks, nor a restyle of a grade the level is not', () => {
    expect(integrationMarkOf(judged(4, { by: 'Kann', address: KANN, mark: 'audited' }), marksFor).look?.added).toBeUndefined()
    expect(integrationMarkOf(judged(3, { address: ATTILA }), marksFor).look).toBeUndefined()
  })

  it('draws Orivon\'s own mark while the provider\'s marks are being asked for the first time, and wears them once they land', () => {
    const asking = (): MarksLookup => ({ marks: undefined, pending: true })
    expect(integrationMarkOf(judged(4, { mark: 'audited' }), asking)).toEqual({ level: 4, by: 'Attila' })
    expect(integrationMarkOf(judged(4, { mark: 'audited' }), marksFor).look).toBeDefined()
  })

  it('carries what the providers warn of as a line, from every provider that warned', () => {
    const warned = integrationMarkOf(judged(4, { warnings: [{ by: 'Kann', kind: 'malware' }] }), marksFor)
    expect(warned.warning).toBe('Warning: malware (Kann)')
    expect(warned.level).toBe(4)
  })
})

const entry = (id: string, extra: Partial<IntegrationEntry> = {}): IntegrationEntry => ({ id, key: 'k', type: 'data-gathering', name: id, builtIn: true, state: 'on', order: 0, installedAt: 0, ...extra }) as IntegrationEntry
const row = (id: string, key = 'k', extra: Partial<PageRow> = {}): PageRow => ({ id, key, type: 'data-gathering', name: id, builtIn: true, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra })
const list = (...rows: PageRow[]): PageList => ({ rows, groups: [], gaps: [] })

describe('integrationMarkFacts: the verdicts a row is read from', () => {
  it('reads each row\'s judgement without asking for it twice, and gives a built-in the same rule as any other', () => {
    const judgementOf = vi.fn((target: IntegrationEntry): IntegrationJudgement => target.builtIn ? judged(4) : { kind: 'none', why: 'no-score' })
    const facts = integrationMarkFacts({ judgementOf }, marksFor)
    expect(facts.markOf(entry('builtin:helios'))).toMatchObject({ level: 4, by: 'Attila' })
    expect(facts.markOf(entry('https://site.example#mine', { builtIn: false }))).toEqual({ level: null, why: 'no-score' })
  })

  it('gives a placeholder and a widget no mark: neither is an integration\'s code to judge', () => {
    const judgementOf = vi.fn((): IntegrationJudgement => judged(4))
    const facts = integrationMarkFacts({ judgementOf }, marksFor)
    expect(facts.markOf(entry('p', { placeholder: true }))).toBeUndefined()
    expect(facts.markOf(entry('w', { widget: { id: 'w', name: 'Widget', entry: '/w' } }))).toBeUndefined()
    expect(judgementOf).not.toHaveBeenCalled()
  })
})

describe('withMarks: the mark on each row of the list', () => {
  it('puts the mark of an integration on every row it has, asking once', () => {
    const markOf = vi.fn((target: IntegrationEntry) => target.id === 'a' ? { level: 4 as const, by: 'Attila' } : { level: null, why: 'no-score' as const })
    const marked = withMarks(list(row('a', 'k1'), row('a', 'k2'), row('b')), [entry('a', { key: 'k1' }), entry('a', { key: 'k2' }), entry('b')], { markOf })
    expect(marked.rows.map((each) => each.mark)).toEqual([{ level: 4, by: 'Attila' }, { level: 4, by: 'Attila' }, { level: null, why: 'no-score' }])
    expect(markOf).toHaveBeenCalledTimes(2)
  })

  it('leaves a row with no mark, and a row the registry does not hold, as it was', () => {
    const marked = withMarks(list(row('widget'), row('gone')), [entry('widget')], { markOf: () => undefined })
    expect(marked.rows.some((each) => 'mark' in each)).toBe(false)
  })

  it('keeps the groups and gaps of the list', () => {
    const before: PageList = { rows: [row('a')], groups: [{ type: 'data-gathering', key: 'k', kind: 'ordered', keepsDefault: false, heading: null, empty: false, canGoBack: false, backWords: 'Back to built-in', servedBy: [] }], gaps: [{ id: 'g', key: 'k', order: 1 }], scoreMix: true }
    const marked = withMarks(before, [entry('a')], { markOf: () => ({ level: 2, by: 'Attila' }) })
    expect({ ...marked, rows: [] }).toEqual({ ...before, rows: [] })
  })
})
