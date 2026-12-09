import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SECTION_LIMITS, boundedSection, clearReportSections, packageSections, registerReportSection } from '../package-sections.js'
import type { ReportSection } from '../package-sections.js'
import { forgetSecrets, noteSecret } from '../secret-scrub.js'

let said: string[]

beforeEach(() => {
  clearReportSections()
  said = []
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => { said.push(String(line)) })
})

afterEach(() => {
  clearReportSections()
  forgetSecrets()
  vi.restoreAllMocks()
})

const counts = (n: number): ReportSection => ({ reads: { answered: n, failed: 0 }, state: 'ready', on: true })

describe('the sections packages add to a report', () => {
  it('are none before a package registers one, and each is read as it stands at the report', () => {
    expect(packageSections()).toEqual({})
    let n = 1
    expect(registerReportSection('alpha', () => counts(n))).toBe(true)
    expect(packageSections()).toEqual({ alpha: counts(1) })
    n = 2
    expect(packageSections()).toEqual({ alpha: counts(2) })
  })

  it('are listed by package name whatever the order they registered in, and two packages never read each other', () => {
    registerReportSection('zeta', () => ({ reads: 1 }))
    registerReportSection('alpha', () => ({ reads: 2 }))
    registerReportSection('mid-1', () => ({ reads: 3 }))
    const sections = packageSections()
    expect(Object.keys(sections)).toEqual(['alpha', 'mid-1', 'zeta'])
    expect(sections).toEqual({ alpha: { reads: 2 }, 'mid-1': { reads: 3 }, zeta: { reads: 1 } })
  })

  it('are replaced by a package that registers again, and refused for a name that is not a package name', () => {
    registerReportSection('alpha', () => ({ reads: 1 }))
    registerReportSection('alpha', () => ({ reads: 9 }))
    expect(packageSections()).toEqual({ alpha: { reads: 9 } })
    for (const name of ['', 'Alpha', '1alpha', 'a b', 'a/b', 'a'.repeat(33), '__proto__']) expect(registerReportSection(name, () => ({ reads: 1 }))).toBe(false)
    expect(Object.keys(packageSections())).toEqual(['alpha'])
  })

  it('are at most as many as the limit, a package that has one still being able to change it', () => {
    for (let i = 0; i < SECTION_LIMITS.sections; i++) expect(registerReportSection(`p${String(i)}`, () => ({ reads: 1 }))).toBe(true)
    expect(registerReportSection('one-more', () => ({ reads: 1 }))).toBe(false)
    expect(registerReportSection('p0', () => ({ reads: 2 }))).toBe(true)
    expect(Object.keys(packageSections())).toHaveLength(SECTION_LIMITS.sections)
    expect(packageSections()['p0']).toEqual({ reads: 2 })
  })

  it('read as absent, with the log saying so once and never what the section held, when the reader throws, while the other sections are still read', () => {
    registerReportSection('alpha', () => { throw new Error('0x00000000000000000000000000000000000000aa is gone') })
    registerReportSection('beta', () => ({ reads: 1 }))
    expect(packageSections()).toEqual({ beta: { reads: 1 } })
    expect(packageSections()).toEqual({ beta: { reads: 1 } })
    expect(said).toEqual(['[report] the section of package alpha is left out: its reader threw'])
  })
})

describe('a section is held to the limits of every value of a report', () => {
  const tooDeep = { a: { b: { c: { d: { e: 1 } } } } }
  const fourLevels = { a: { b: { c: { d: 1 } } } }
  const wide = (n: number): ReportSection => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${String(i)}`, i]))

  it('takes numbers, switches and fixed words, up to the depth, key count and size', () => {
    expect(boundedSection({ n: 1.5, zero: 0, on: false, state: 'not-ready', words: 'a.b_c-d' })).toEqual({ n: 1.5, zero: 0, on: false, state: 'not-ready', words: 'a.b_c-d' })
    expect(boundedSection(fourLevels)).toEqual(fourLevels)
    expect(boundedSection(wide(SECTION_LIMITS.keysPerObject))).toEqual(wide(SECTION_LIMITS.keysPerObject))
  })

  it('refuses whole a section that is too deep, has too many keys at a level or in all, or is too large', () => {
    expect(boundedSection(tooDeep)).toBeUndefined()
    expect(boundedSection(wide(SECTION_LIMITS.keysPerObject + 1))).toBeUndefined()
    const groups = Object.fromEntries(Array.from({ length: 4 }, (_, g) => [`g${String(g)}`, wide(20)]))
    expect(boundedSection(groups)).toBeUndefined()
    const long = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`${'k'.repeat(29)}${String(i).padStart(2, '0')}`, 123456789012345]))
    expect(boundedSection({ one: long, two: long })).toBeUndefined()
  })

  it('refuses a number that is not finite, a list, a null, a function and a word that could be an address, a path, a sentence or too long', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, [1], [], null, undefined, () => 1, 'https://site.example/', 'site.example/x', 'a b', '0x00000000000000000000000000000000000000aa', 'a@b', '', 'x'.repeat(SECTION_LIMITS.text + 1)]) {
      expect(boundedSection({ field: bad }), String(bad)).toBeUndefined()
    }
    expect(boundedSection({ nested: { field: [1] } })).toBeUndefined()
  })

  it('refuses a key that is not a plain word, and a value that is not a plain object', () => {
    for (const key of ['', '1a', 'a b', 'a/b', '_x', 'k'.repeat(SECTION_LIMITS.keyText + 1)]) expect(boundedSection({ [key]: 1 }), key).toBeUndefined()
    expect(boundedSection(JSON.parse('{"__proto__": {"x": 1}}'))).toBeUndefined()
    for (const bad of [null, undefined, 3, 'text', [], new Date(), new Map(), class Section {}]) expect(boundedSection(bad)).toBeUndefined()
    expect(boundedSection(Object.create(null) as unknown)).toEqual({})
  })

  it('reads as absent in a report, with one line in the log, a section that breaks a limit, and never cuts it to fit', () => {
    registerReportSection('alpha', () => wide(SECTION_LIMITS.keysPerObject + 1))
    registerReportSection('beta', () => ({ site: 'https://bank.example/account' }))
    registerReportSection('gamma', () => ({ reads: 1 }))
    expect(packageSections()).toEqual({ gamma: { reads: 1 } })
    packageSections()
    expect(said).toEqual([
      '[report] the section of package alpha is left out: it is not within the limits of a section',
      '[report] the section of package beta is left out: it is not within the limits of a section'
    ])
    expect(said.join()).not.toContain('bank.example')
  })

  it('is a copy, so what the package changes of its own object after the report is made never reaches the report', () => {
    const own = { reads: { answered: 1 } }
    registerReportSection('alpha', () => own)
    const first = packageSections()
    own.reads.answered = 5
    expect(first).toEqual({ alpha: { reads: { answered: 1 } } })
  })
})

describe('what a section says goes through the scrub of every value of a report', () => {
  it('has a secret the run noted masked wherever a word of it holds one', () => {
    noteSecret('key-0123456789abcdef')
    registerReportSection('alpha', () => ({ state: 'key-0123456789abcdef', reads: { answered: 1 } }))
    const section = packageSections()['alpha']
    expect(JSON.stringify(section)).not.toContain('0123456789abcdef')
    expect(section).toMatchObject({ reads: { answered: 1 } })
  })

  it('reads as it did when nothing was noted', () => {
    registerReportSection('alpha', () => ({ state: 'ready' }))
    expect(packageSections()).toEqual({ alpha: { state: 'ready' } })
  })
})
