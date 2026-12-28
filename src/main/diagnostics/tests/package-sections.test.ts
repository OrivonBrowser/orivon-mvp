import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { SECTION_LIMITS, boundedSection, clearReportSections, packageSections, plainSections, registerReportSection, statedSections } from '../package-sections.js'
import type { ReportSection } from '../package-sections.js'
import { forgetSecrets, noteSecret } from '../secret-scrub.js'
import { FACTS } from './report-fixtures.js'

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
const COUNT_WORDS = ['reads', 'answered', 'failed', 'state', 'ready', 'on']
const READS = ['reads']

/** Every key and string value `value` holds: the list of a package that declared all of them. */
const declaring = (value: unknown): string[] => typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, entry]) => [key, ...declaring(entry)]) : []

describe('the sections packages add to a report', () => {
  it('are none before a package registers one, and each is read as it stands at the report', () => {
    expect(packageSections()).toEqual({})
    let n = 1
    expect(registerReportSection('alpha', () => counts(n), COUNT_WORDS)).toBe(true)
    expect(packageSections()).toEqual({ alpha: counts(1) })
    n = 2
    expect(packageSections()).toEqual({ alpha: counts(2) })
  })

  it('are listed by package name whatever the order they registered in, and two packages never read each other', () => {
    registerReportSection('zeta', () => ({ reads: 1 }), READS)
    registerReportSection('alpha', () => ({ reads: 2 }), READS)
    registerReportSection('mid-1', () => ({ reads: 3 }), READS)
    const sections = packageSections()
    expect(Object.keys(sections)).toEqual(['alpha', 'mid-1', 'zeta'])
    expect(sections).toEqual({ alpha: { reads: 2 }, 'mid-1': { reads: 3 }, zeta: { reads: 1 } })
  })

  it('are replaced by a package that registers again, and refused for a name that is not a package name', () => {
    registerReportSection('alpha', () => ({ reads: 1 }), READS)
    registerReportSection('alpha', () => ({ reads: 9 }), READS)
    expect(packageSections()).toEqual({ alpha: { reads: 9 } })
    for (const name of ['', 'Alpha', '1alpha', 'a b', 'a/b', 'a'.repeat(33), '__proto__']) expect(registerReportSection(name, () => ({ reads: 1 }), READS)).toBe(false)
    expect(Object.keys(packageSections())).toEqual(['alpha'])
  })

  it('are at most as many as the limit, a package that has one still being able to change it', () => {
    for (let i = 0; i < SECTION_LIMITS.sections; i++) expect(registerReportSection(`p${String(i)}`, () => ({ reads: 1 }), READS)).toBe(true)
    expect(registerReportSection('one-more', () => ({ reads: 1 }), READS)).toBe(false)
    expect(registerReportSection('p0', () => ({ reads: 2 }), READS)).toBe(true)
    expect(Object.keys(packageSections())).toHaveLength(SECTION_LIMITS.sections)
    expect(packageSections()['p0']).toEqual({ reads: 2 })
  })

  it('read as absent, with the log saying so once and never what the section held, when the reader throws, while the other sections are still read', () => {
    registerReportSection('alpha', () => { throw new Error('0x00000000000000000000000000000000000000aa is gone') }, READS)
    registerReportSection('beta', () => ({ reads: 1 }), READS)
    expect(packageSections()).toEqual({ beta: { reads: 1 } })
    expect(packageSections()).toEqual({ beta: { reads: 1 } })
    expect(said).toEqual(['[report] the section of package alpha is left out: its reader threw'])
  })
})

describe('a section is held to the limits of every value of a report', () => {
  const tooDeep = { a: { b: { c: { d: { e: 1 } } } } }
  const fourLevels = { a: { b: { c: { d: 1 } } } }
  const wide = (n: number): ReportSection => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${String(i)}`, i]))
  const bounded = (value: unknown): ReportSection | undefined => boundedSection(value, declaring(value))

  it('takes numbers, switches and declared words, up to the depth, key count and size', () => {
    const plain = { n: 1.5, zero: 0, on: false, state: 'not-ready', words: 'a_b-c' }
    expect(bounded(plain)).toEqual(plain)
    expect(bounded(fourLevels)).toEqual(fourLevels)
    expect(bounded(wide(SECTION_LIMITS.keysPerObject))).toEqual(wide(SECTION_LIMITS.keysPerObject))
  })

  it('refuses whole a section that is too deep, has too many keys at a level or in all, or is too large', () => {
    expect(bounded(tooDeep)).toBeUndefined()
    expect(bounded(wide(SECTION_LIMITS.keysPerObject + 1))).toBeUndefined()
    const groups = Object.fromEntries(Array.from({ length: 4 }, (_, g) => [`g${String(g)}`, wide(20)]))
    expect(bounded(groups)).toBeUndefined()
    const long = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`${'k'.repeat(29)}${String(i).padStart(2, '0')}`, 123456789012345]))
    expect(bounded({ one: long, two: long })).toBeUndefined()
  })

  it('refuses a number that is not finite, a list, a null, a function, and a word that could be an address, a path, a sentence or too long, even one the package declared', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, [1], [], null, undefined, () => 1, 'https://site.example/', 'site.example/x', 'a b', '0x00000000000000000000000000000000000000aa', 'a@b', '', 'x'.repeat(SECTION_LIMITS.text + 1)]) {
      expect(boundedSection({ field: bad }, ['field']), String(bad)).toBeUndefined()
      if (typeof bad === 'string') expect(boundedSection({ field: bad }, ['field', bad]), bad).toBeUndefined()
    }
    expect(boundedSection({ nested: { field: [1] } }, ['nested', 'field'])).toBeUndefined()
  })

  it('refuses a key that is not a plain word, even one the package declared, and a value that is not a plain object', () => {
    for (const key of ['', '1a', 'a b', 'a/b', '_x', 'k'.repeat(SECTION_LIMITS.keyText + 1)]) expect(boundedSection({ [key]: 1 }, [key]), key).toBeUndefined()
    expect(boundedSection(JSON.parse('{"__proto__": {"x": 1}}'), ['__proto__', 'x'])).toBeUndefined()
    for (const bad of [null, undefined, 3, 'text', [], new Date(), new Map(), class Section {}]) expect(boundedSection(bad, ['text'])).toBeUndefined()
    expect(boundedSection(Object.create(null) as unknown, [])).toEqual({})
  })

  it('reads as absent in a report, with one line in the log, a section that breaks a limit, and never cuts it to fit', () => {
    registerReportSection('alpha', () => wide(SECTION_LIMITS.keysPerObject + 1), declaring(wide(SECTION_LIMITS.keysPerObject + 1)))
    registerReportSection('beta', () => ({ site: 'https://bank.example/account' }), ['site'])
    registerReportSection('gamma', () => ({ reads: 1 }), READS)
    expect(packageSections()).toEqual({ gamma: { reads: 1 } })
    packageSections()
    expect(said).toEqual([
      '[report] the section of package alpha is left out: it is not within the limits of a section',
      '[report] the section of package beta is left out: it holds a key or a word its package did not declare'
    ])
    expect(said.join()).not.toContain('bank.example')
  })

  it('is a copy, so what the package changes of its own object after the report is made never reaches the report', () => {
    const own = { reads: { answered: 1 } }
    registerReportSection('alpha', () => own, ['reads', 'answered'])
    const first = packageSections()
    own.reads.answered = 5
    expect(first).toEqual({ alpha: { reads: { answered: 1 } } })
  })
})

describe('a section holds only the keys and words its package declared', () => {
  const LOOKALIKES = ['rpc.ankr.com', '192.168.1.10', 'vitalik.eth', 'localhost', 'bafybeife66rdie2cphpxps6eas4mg5', '0c8b0442753e888b6261bc94a02cefed', 'uniswap-org', 'a0c8b0442753e888b6261bc94a02cef', 'bank_example_com']
  const DECLARED = ['state', 'ready', 'reads']

  it('leaves out a host, an address, a name and a hex fragment as a value, and keeps a word the package declared', () => {
    for (const value of LOOKALIKES) expect(boundedSection({ state: value }, DECLARED), value).toBeUndefined()
    expect(boundedSection({ state: 'ready', reads: 3 }, DECLARED)).toEqual({ state: 'ready', reads: 3 })
  })

  it('leaves out a host, an address, a name and a hex fragment as a key, and keeps a key the package declared', () => {
    for (const key of LOOKALIKES) expect(boundedSection({ [key]: 1 }, DECLARED), key).toBeUndefined()
    expect(boundedSection({ reads: { state: 'ready' } }, DECLARED)).toEqual({ reads: { state: 'ready' } })
  })

  it('is read as absent in a report, the log saying a key or a word was not declared and never which', () => {
    registerReportSection('alpha', () => ({ reads: 1, state: 'rpc.ankr.com' }), DECLARED)
    registerReportSection('beta', () => ({ 'uniswap-org': 3 }), DECLARED)
    registerReportSection('gamma', () => ({ reads: 1, state: 'ready' }), DECLARED)
    expect(packageSections()).toEqual({ gamma: { reads: 1, state: 'ready' } })
    expect(said).toEqual([
      '[report] the section of package alpha is left out: it holds a key or a word its package did not declare',
      '[report] the section of package beta is left out: it holds a key or a word its package did not declare'
    ])
    expect(said.join()).not.toMatch(/ankr|uniswap/)
  })

  it('is refused at registration when a word it declares is not a plain word, and the log never says which', () => {
    for (const word of ['rpc.ankr.com', 'a b', '', 'x'.repeat(SECTION_LIMITS.text + 1), 'https://site.example/']) {
      expect(registerReportSection('alpha', () => ({ reads: 1 }), ['reads', word]), word).toBe(false)
    }
    expect(packageSections()).toEqual({})
    expect(said).toEqual(['[report] the section of package alpha is left out: a word it declares is not a plain word'])
  })

  it('is stated again in a report from the words its package registered, and by a package that registered none not at all', () => {
    registerReportSection('alpha', () => ({ reads: 1 }), DECLARED)
    const wider = { alpha: { reads: 1, state: 'rpc.ankr.com' }, beta: { reads: 2 }, zeta: { reads: 3, state: 'ready' } }
    registerReportSection('zeta', () => ({}), DECLARED)
    expect(statedSections(wider)).toEqual({ zeta: { reads: 3, state: 'ready' } })
    expect(said).toEqual([
      '[report] the section of package alpha is left out: it holds a key or a word its package did not declare',
      '[report] the section of package beta is left out: its package registered no section'
    ])
  })
})

describe('what a section says goes through the scrub of every value of a report', () => {
  const SECRET = 'key-0123456789abcdef'

  it('leaves out a section that holds a secret the run noted, with a line in the log, and the report built from the sections has no trace of it', () => {
    noteSecret(SECRET)
    registerReportSection('alpha', () => ({ state: SECRET, reads: { answered: 1 } }), ['state', SECRET, 'reads', 'answered'])
    registerReportSection('beta', () => ({ state: 'ready' }), ['state', 'ready'])
    const sections = packageSections()
    expect(sections).toEqual({ beta: { state: 'ready' } })
    expect(said).toEqual(['[report] the section of package alpha is left out: it held a noted secret'])
    const report = buildDiagnostics({ ...FACTS, packages: sections })
    expect(report.packages).toEqual({ beta: { state: 'ready' } })
    expect(JSON.stringify(report)).not.toContain('0123456789abcdef')
    expect(JSON.stringify(report.packages)).not.toContain('••••')
  })

  it('leaves out of a report a section whose secret was already masked', () => {
    registerReportSection('alpha', () => ({ state: 'ready' }), ['state', 'ready'])
    const report = buildDiagnostics({ ...FACTS, packages: { alpha: { state: '••••' } } })
    expect(report.packages).toEqual({})
  })

  it('reads as it did when nothing was noted', () => {
    registerReportSection('alpha', () => ({ state: 'ready' }), ['state', 'ready'])
    expect(packageSections()).toEqual({ alpha: { state: 'ready' } })
  })
})

describe('the sentences a package gives of its section', () => {
  const words = ['calls', 'state', 'ready']

  it('are made from the stated section, under the package\'s title, and copied with the report', () => {
    clearReportSections()
    registerReportSection('example', () => ({ calls: 2 }), words, { title: 'Example', lines: (section) => [`Calls: ${String(section['calls'])}.`] })
    registerReportSection('quiet', () => ({ state: 'ready' }), words)
    const stated = statedSections({ example: { calls: 2 }, quiet: { state: 'ready' } })
    expect(plainSections(stated)).toEqual([{ title: 'Example', lines: ['Calls: 2.'] }])
    expect(plainSections({})).toEqual([])
  })

  it('are left out when they cannot be made, and the others stay', () => {
    clearReportSections()
    registerReportSection('broken', () => ({ calls: 1 }), words, { title: 'Broken', lines: () => { throw new Error('no') } })
    registerReportSection('empty', () => ({ calls: 1 }), words, { title: 'Empty', lines: () => [] })
    expect(plainSections({ broken: { calls: 1 }, empty: { calls: 1 } })).toEqual([])
  })
})
