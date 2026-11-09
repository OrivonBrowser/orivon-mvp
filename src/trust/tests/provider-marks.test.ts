import { describe, expect, it } from 'vitest'
import { MIN_CONTRAST, PLATE_TINTS, plateContrast } from '../mark-values.js'
import { DEFAULT_MARKS, MARKS_SUBJECT, MAX_MARKS, addedOf, lookOf, parseMarks, resolveMark, restyleOf } from '../provider-marks.js'
import type { MarksParse, ProviderMarks } from '../provider-marks.js'

const mark = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, ...overrides
})

const file = (marks: unknown, extra: Record<string, unknown> = {}): unknown => ({ standard: 'orivon-web3-score/1', subject: MARKS_SUBJECT, updated: '2026-11-05', marks, ...extra })

function parsed (marks: unknown): ProviderMarks {
  const read = parseMarks(file(marks))
  if (read.kind !== 'ok') throw new Error(read.reason)
  return read.marks
}

const malformed = (read: MarksParse): string => (read.kind === 'malformed' ? read.reason : 'ok')

describe('parseMarks: what a file may hold', () => {
  it('reads a mark whole and writes its values back', () => {
    const read = parsed([mark({ icon: { path: 'M12 2 L22 22 L2 22 Z' }, note: 'Checked by hand.', tone: '#2563EB' })])
    expect(read.updated).toBe('2026-11-05')
    expect(read.marks).toEqual([{
      id: 'audited',
      label: 'Audited',
      tone: '#2563eb',
      ink: { light: '#1e3a8a', dark: '#bfdbfe' },
      icon: 'M 12 2 L 22 22 L 2 22 Z',
      note: 'Checked by hand.',
      restyles: undefined,
      readable: true
    }])
  })

  it('takes a mark with an icon, a note and a restyle left out', () => {
    expect(parsed([mark()]).marks[0]).toMatchObject({ icon: undefined, note: undefined, restyles: undefined })
  })

  it('takes a file of no marks, and of exactly the most', () => {
    expect(parsed([]).marks).toEqual([])
    const many = Array.from({ length: MAX_MARKS }, (_, n) => mark({ id: `mark-${String(n)}` }))
    expect(parsed(many).marks).toHaveLength(MAX_MARKS)
  })

  it('refuses the whole file for one mark past the most', () => {
    const over = Array.from({ length: MAX_MARKS + 1 }, (_, n) => mark({ id: `mark-${String(n)}` }))
    expect(malformed(parseMarks(file(over)))).toMatch(/more than 16 marks/)
  })

  it('refuses a file that is not this standard, another subject, a missing or false date, and marks that are not a list', () => {
    expect(parseMarks(null).kind).toBe('malformed')
    expect(parseMarks([]).kind).toBe('malformed')
    expect(parseMarks(file([], { standard: 'orivon-web3-score/2' })).kind).toBe('malformed')
    expect(parseMarks(file([], { subject: 'filters' })).kind).toBe('malformed')
    expect(parseMarks(file([], { updated: 'yesterday' })).kind).toBe('malformed')
    expect(parseMarks(file([], { updated: '2026-13-45' })).kind).toBe('malformed')
    expect(parseMarks(file([], { updated: undefined })).kind).toBe('malformed')
    expect(parseMarks(file({})).kind).toBe('malformed')
    expect(parseMarks(file(undefined)).kind).toBe('malformed')
  })
})

describe('parseMarks: values a provider may not send', () => {
  it.each([
    ['a short hex', { tone: '#25b' }],
    ['a colour name', { tone: 'blue' }],
    ['a function', { tone: 'rgb(1, 2, 3)' }],
    ['a variable', { tone: 'var(--wlevel4)' }],
    ['an alpha channel', { tone: '#2563eb80' }],
    ['style text', { tone: '#2563eb; background: url(x)' }],
    ['a number', { tone: 0x2563eb }],
    ['no tone', { tone: undefined }],
    ['a light ink that is not a colour', { ink: { light: 'dark', dark: '#bfdbfe' } }],
    ['a dark ink that is missing', { ink: { light: '#1e3a8a' } }],
    ['an ink that is one colour', { ink: '#1e3a8a' }],
    ['no ink', { ink: undefined }]
  ])('refuses the whole file for %s', (_why, fields) => {
    expect(parseMarks(file([mark({ id: 'ok-one' }), mark(fields)])).kind).toBe('malformed')
  })

  it.each([
    ['a right-to-left override', 'Au‮dited'],
    ['a zero-width space', 'Au​dited'],
    ['a new line', 'Au\ndited'],
    ['more than 12 characters', 'Thirteen char'],
    ['nothing', ''],
    ['only blanks', '  '],
    ['no text', 7]
  ])('refuses the whole file for a label with %s', (_why, label) => {
    const read = parseMarks(file([mark({ label })]))
    expect(read.kind === 'malformed' ? read.reason : 'ok').toMatch(/^mark 1 has a label/)
  })

  it('writes a label in Unicode form C', () => {
    expect(parsed([mark({ label: 'Café' })]).marks[0]?.label).toBe('Café')
  })

  it.each([
    ['an id with a capital', { id: 'Audited' }],
    ['an id with an underscore', { id: 'au_dited' }],
    ['an id past 24 characters', { id: 'a'.repeat(25) }],
    ['no id', { id: undefined }],
    ['a note past 300 characters', { note: 'x'.repeat(301) }],
    ['a note that is not text', { note: 4 }],
    ['a note that is null', { note: null }],
    ['a note with a bidirectional control', { note: 'Fine ‮.' }],
    ['a restyle of Web?', { restyles: 'web?' }],
    ['a restyle of Unprotected', { restyles: 'unprotected' }],
    ['a restyle that is not text', { restyles: 3 }],
    ['an icon that is text', { icon: 'M0 0 L1 1' }],
    ['an icon that is null', { icon: null }],
    ['an icon with no path', { icon: {} }],
    ['an icon whose path is markup', { icon: { path: '<svg onload=alert(1)>' } }],
    ['an icon whose path is not a path', { icon: { path: 'javascript:alert(1)' } }],
    ['an icon whose path breaks the grammar', { icon: { path: 'M0 0 L1' } }],
    ['an icon whose path has a huge number', { icon: { path: 'M0 0 L1e308 1' } }]
  ])('refuses the whole file for %s', (_why, fields) => {
    expect(parseMarks(file([mark(fields)])).kind).toBe('malformed')
  })

  it('refuses the whole file for an icon path past 1 KiB as it is written back, however short it was sent', () => {
    const path = `M0 0${' L1 1'.repeat(170)}`
    expect(path.length).toBeLessThanOrEqual(1024)
    expect(parseMarks(file([mark({ icon: { path } })])).kind).toBe('malformed')
    const fits = `M0 0${' L1 1'.repeat(169)}`
    expect(parseMarks(file([mark({ icon: { path: fits } })])).kind).toBe('ok')
    expect(parseMarks(file([mark({ icon: { path: `M0 0${'l1 1'.repeat(250)}` } })])).kind).toBe('malformed')
  })

  it('writes an icon back in a form it reads again whole, so a stored look keeps its icon', () => {
    const icon = parsed([mark({ icon: { path: `M0 0${' L1 1'.repeat(169)}` } })]).marks[0]?.icon
    expect(icon).toHaveLength(1019)
    const look = lookOf('P', parsed([mark({ id: 'web3', label: 'Web3', restyles: 'web3', icon: { path: icon } })]), undefined, 4, 4)
    expect(look?.graded?.icon).toBe(icon)
  })

  it('refuses the whole file for two marks with one id, and for a mark that is not an object', () => {
    expect(malformed(parseMarks(file([mark(), mark({ label: 'Other' })])))).toMatch(/two marks have the id audited/)
    expect(parseMarks(file([mark(), 'audited'])).kind).toBe('malformed')
    expect(parseMarks(file([null])).kind).toBe('malformed')
  })

  it('refuses the whole file for two marks that restyle one graded mark', () => {
    expect(malformed(parseMarks(file([mark({ restyles: 'web3' }), mark({ id: 'other', restyles: 'web3' })])))).toMatch(/two marks restyle web3/)
    expect(parseMarks(file([mark({ restyles: 'web3' }), mark({ id: 'other', restyles: 'web2' })])).kind).toBe('ok')
  })
})

describe('parseMarks: the words Orivon draws itself', () => {
  it.each(['Web2', 'Web2.5', 'Web3', 'Web?', 'Unprotected', 'Warning', 'WEB3', 'web 3', 'Wéb3', 'Safe!', 'Web3 ok', 'Un-protected'])('refuses a new mark labelled %j', (label) => {
    expect(malformed(parseMarks(file([mark({ label })])))).toMatch(/word Orivon draws itself/)
  })

  const LOOKALIKES = [
    '\u051C\u0415\u0412' + '3', '\u051C\u0395\u0392' + '3', '\u13D4\u13AC\u13F4' + '3', 'Web\u01B7',
    'Web\u2010' + '3', 'Web\u2011' + '3', 'Web\u2013' + '3', 'Web\u2212' + '3', 'Web/3', '\u2757', '\u01C3',
    'VVeb3', 'VVEB3', 'Vveb3', 'uueb3', '\\/\\/eb3', '\\X/eb3', 'Waming', '\\/Veb3', 'V\\/eb3', 'Wa/\\/\\ing', 'Uunprotected'
  ]

  it.each(LOOKALIKES)('refuses %j as an added mark', (label) => {
    expect(malformed(parseMarks(file([mark({ label })])))).toMatch(/word Orivon draws itself|not plain text/)
  })

  it.each(LOOKALIKES)('refuses %j as a restyle of Web2', (label) => {
    expect(malformed(parseMarks(file([mark({ label, restyles: 'web2' })])))).toMatch(/word Orivon draws itself|not plain text/)
  })

  it('refuses a Level 1 restyle worded and coloured as Web3, however its W is drawn', () => {
    const web3Look = { tone: '#22c55e', ink: { light: '#166534', dark: '#86efac' }, restyles: 'web2' }
    for (const label of ['VVeb3', 'Vveb3', '\\/\\/eb3']) expect(malformed(parseMarks(file([mark({ id: 'web2', label, ...web3Look })])))).toMatch(/word Orivon draws itself/)
    expect(parseMarks(file([mark({ id: 'web2', label: 'Web2', ...web3Look })])).kind).toBe('ok')
  })

  it('lets a restyle of Web3 carry its own word drawn with two letters, and no other', () => {
    expect(parseMarks(file([mark({ id: 'web3', label: 'VVeb3', restyles: 'web3' })])).kind).toBe('ok')
    expect(parseMarks(file([mark({ id: 'web3', label: 'VVeb2', restyles: 'web3' })])).kind).toBe('malformed')
  })

  it('refuses a label that carries a Cyrillic letter to pass for Latin', () => {
    expect(parseMarks(file([mark({ label: 'Wеb3' })])).kind).toBe('malformed')
  })

  it('lets a mark carry the word of the graded mark it restyles, and no other', () => {
    expect(parseMarks(file([mark({ id: 'web3', label: 'Web3', restyles: 'web3' })])).kind).toBe('ok')
    expect(parseMarks(file([mark({ id: 'web25', label: 'Web2.5', restyles: 'web25' })])).kind).toBe('ok')
    expect(parseMarks(file([mark({ id: 'web2', label: 'Web2', restyles: 'web2' })])).kind).toBe('ok')
    expect(parseMarks(file([mark({ label: 'Web3', restyles: 'web2' })])).kind).toBe('malformed')
    expect(parseMarks(file([mark({ label: 'Web2.5', restyles: 'web2' })])).kind).toBe('malformed')
    expect(parseMarks(file([mark({ label: 'Web2', restyles: 'web25' })])).kind).toBe('malformed')
    expect(parseMarks(file([mark({ label: 'Web3 Warning', restyles: 'web3' })])).kind).toBe('malformed')
  })

  it('does not take a restyle as leave to be Web? or Unprotected', () => {
    expect(parseMarks(file([mark({ label: 'Web?', restyles: 'web3' })])).kind).toBe('malformed')
    expect(parseMarks(file([mark({ label: 'Unprotected', restyles: 'web2' })])).kind).toBe('malformed')
  })

  it('leaves a word that merely sits near a reserved one alone', () => {
    for (const label of ['Webby', 'Spider web', 'Trusted', 'Verified', 'Clean', 'Governed', 'Warm']) expect(parseMarks(file([mark({ label })])).kind).toBe('ok')
  })
})

describe('parseMarks: a restyle names its grade in the provider\'s own words, and carries no word Orivon draws itself', () => {
  const web3Look = { tone: '#22c55e', ink: { light: '#166534', dark: '#86efac' } }
  /** Letters that draw as the W or the 3 of Web3 and that Unicode's table of look-alikes does not fold to them: the known limit of the rule. */
  const OUTSIDE_THE_TABLE = ['\u15EFeb3', '\u2C72eb3', 'Web\u025C']
  const restyle = (label: string, restyles: string, extra: Record<string, unknown> = {}): MarksParse => parseMarks(file([mark({ id: restyles, label, restyles, ...extra })]))

  it.each(['Legacy', 'Classic', 'Old school', '\u{1F9D3}', 'Web2 plus', 'Old Web2', 'Web 2 beta', 'Web2', 'WEB 2', 'Wéb2', 'VVeb2'])('draws a Web2 restyle labelled %j', (label) => {
    const read = restyle(label, 'web2')
    if (read.kind !== 'ok') throw new Error(`${label}: ${read.reason}`)
    expect(read.marks.marks[0]).toMatchObject({ restyles: 'web2', readable: true })
    expect(restyleOf(read.marks, 'web2')).toMatchObject({ label })
    expect(lookOf('Kann', read.marks, undefined, 1, 1)).toMatchObject({ graded: { label } })
    expect(resolveMark(read.marks, undefined, 'web2').graded).toMatchObject({ label })
  })

  it('draws each grade\'s restyle by the label it gives, whatever that says of its own grade', () => {
    const set = parsed([
      mark({ id: 'web2', label: 'Legacy', restyles: 'web2' }),
      mark({ id: 'web25', label: 'Web 2.5', restyles: 'web25' }),
      mark({ id: 'web3', label: 'Web3 ok', restyles: 'web3' })
    ])
    expect(set.marks.map((held) => held.readable)).toEqual([true, true, true])
    expect(restyleOf(set, 'web2')).toMatchObject({ label: 'Legacy' })
    expect(restyleOf(set, 'web25')).toMatchObject({ label: 'Web 2.5' })
    expect(restyleOf(set, 'web3')).toMatchObject({ label: 'Web3 ok' })
  })

  it.each(OUTSIDE_THE_TABLE)('draws a Web2 restyle labelled %j, a look-alike outside UTS #39 that the rule cannot see', (label) => {
    const set = parsed([mark({ id: 'web2', label, restyles: 'web2', ...web3Look })])
    expect(set.marks[0]).toMatchObject({ restyles: 'web2', readable: true })
    expect(lookOf('Kann', set, undefined, 1, 1)).toMatchObject({ graded: { label } })
  })

  it.each([
    ['Web3 Legacy', 'web2'], ['Legacy Web3', 'web2'], ['Web2 or Web3', 'web2'], ['Web3', 'web2'], ['Web2.5', 'web2'], ['Web2 Web3', 'web2'], ['Web2', 'web25'], ['Web2', 'web3'], ['Web2.5', 'web3'],
    ['Web?', 'web2'], ['Web ?', 'web25'], ['Unprotected', 'web2'], ['Un protected', 'web3'], ['Warning', 'web2'], ['Legacy!', 'web2'], ['!', 'web3']
  ])('refuses the whole file for the label %j on a restyle of %s, which holds a word Orivon draws itself', (label, restyles) => {
    expect(malformed(restyle(label, restyles))).toMatch(/word Orivon draws itself/)
  })

  it.each([
    ['Web\uA76B', 'web2'], ['Web\u2CC5', 'web2'], ['\u2375eb3', 'web2'], ['We\u13FC3', 'web2'], ['Web\u03E9', 'web3'],
    ['WAR\u{1D6B4}ING', 'web2'], ['WAR\u2C9AING', 'web3'], ['W\u13AARNING', 'web2'], ['W\uAB7Arning', 'web25'], ['WARNING', 'web2'],
    ['Web\u2162', 'web2'], ['Web III', 'web2'], ['Web Ill', 'web2'], ['Weblll', 'web25'], ['Web III Old', 'web2'], ['Web \u2161.\u2164', 'web3'], ['Web\u2778', 'web2'], ['Web\u24F7', 'web25'], ['Web\u203D', 'web2'], ['Web\u2E2E', 'web3'], ['\u26A0', 'web3'], ['Web\u00BF', 'web25']
  ])('refuses the whole file for the label %j on a restyle of %s, which a character the table reads again or a mark of the fold spells out', (label, restyles) => {
    expect(malformed(restyle(label, restyles))).toMatch(/word Orivon draws itself/)
  })

  it.each(['Web Lite', 'Web Link', 'Web Light', 'Weblink', 'Web Linux', 'Web Life', 'Web Live', 'Web Illusion', 'Cobweb Lily'])('draws a Web3 restyle labelled %j, a word that holds the letters of a Roman numeral', (label) => {
    const read = restyle(label, 'web3')
    if (read.kind !== 'ok') throw new Error(`${label}: ${read.reason}`)
    expect(restyleOf(read.marks, 'web3')).toMatchObject({ label })
  })

  it.each(['Web Three', 'Web Two', 'Webthree'])('draws a Web2 restyle labelled %j, a number spelled out that the fold does not read', (label) => {
    const read = restyle(label, 'web2')
    if (read.kind !== 'ok') throw new Error(`${label}: ${read.reason}`)
    expect(restyleOf(read.marks, 'web2')).toMatchObject({ label })
  })

  it('holds an added mark\'s label to the same refusal, and draws it beside the graded mark and never in its place', () => {
    const set = parsed([mark({ id: 'plain', label: OUTSIDE_THE_TABLE[0], ...web3Look })])
    expect(addedOf(set, 'plain')).toMatchObject({ label: OUTSIDE_THE_TABLE[0] })
    expect(resolveMark(set, 'plain', 'web2').graded).toEqual(DEFAULT_MARKS.web2)
    expect(malformed(parseMarks(file([mark({ label: 'Legacy Web3' })])))).toMatch(/word Orivon draws itself/)
  })
})

describe('parseMarks: fields it does not know', () => {
  it('ignores them at every level, so a later addition does not make the file unusable', () => {
    const read = parseMarks(file(
      [mark({ future: true, ink: { light: '#1e3a8a', dark: '#bfdbfe', high: '#000000' }, icon: { path: 'M0 0 L1 1', viewBox: '0 0 99 99' }, style: 'color:red' })],
      { version: 2, owner: 'x' }
    ))
    expect(read.kind).toBe('ok')
    expect(read.kind === 'ok' ? Object.keys(read.marks.marks[0] ?? {}).sort() : []).toEqual(['icon', 'id', 'ink', 'label', 'note', 'readable', 'restyles', 'tone'])
  })
})

describe('parseMarks: ink that does not read', () => {
  it('keeps the mark, unreadable, when either ink is under 4.5:1 on its plate', () => {
    const marks = parsed([
      mark({ id: 'ok-one' }),
      mark({ id: 'faint-light', ink: { light: '#93c5fd', dark: '#bfdbfe' } }),
      mark({ id: 'faint-dark', ink: { light: '#1e3a8a', dark: '#1e40af' } }),
      mark({ id: 'same-as-tone', ink: { light: '#2563eb', dark: '#2563eb' } }),
      mark({ id: 'faint-hover', tone: '#000000', ink: { light: '#4a4a4a', dark: '#ffffff' } })
    ])
    expect(marks.marks.map((m) => [m.id, m.readable])).toEqual([['ok-one', true], ['faint-light', false], ['faint-dark', false], ['same-as-tone', false], ['faint-hover', false]])
  })
})

describe('resolveMark', () => {
  const marks = parsed([
    mark(),
    mark({ id: 'web3', label: 'Web3', tone: '#16a34a', ink: { light: '#14532d', dark: '#bbf7d0' }, restyles: 'web3' }),
    mark({ id: 'faint', label: 'Faint', ink: { light: '#93c5fd', dark: '#bfdbfe' } }),
    mark({ id: 'faint-web2', label: 'Web2', restyles: 'web2', ink: { light: '#fdba74', dark: '#fdba74' } })
  ])

  it('draws Orivon\'s own graded mark when the provider has no marks', () => {
    expect(resolveMark(undefined, undefined, 'web2')).toEqual({ graded: DEFAULT_MARKS.web2, added: undefined })
    expect(resolveMark(undefined, 'audited', 'web3')).toEqual({ graded: DEFAULT_MARKS.web3, added: undefined })
    expect(resolveMark({ updated: '2026-11-05', marks: [] }, 'audited', 'web25')).toEqual({ graded: DEFAULT_MARKS.web25, added: undefined })
  })

  it('draws a mark the evaluation names beside the graded mark, never in its place', () => {
    const resolved = resolveMark(marks, 'audited', 'web25')
    expect(resolved.graded).toEqual(DEFAULT_MARKS.web25)
    expect(resolved.added).toEqual({ id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined })
  })

  it('draws the provider\'s restyle of a class for every verdict of that class, named or not', () => {
    for (const id of [undefined, 'audited', 'web3', 'unknown']) expect(resolveMark(marks, id, 'web3').graded).toMatchObject({ id: 'web3', tone: '#16a34a' })
    expect(resolveMark(marks, undefined, 'web3').added).toBeUndefined()
    expect(resolveMark(marks, 'audited', 'web3').added).toMatchObject({ id: 'audited' })
  })

  it('never lets a restyle dress a verdict of another class', () => {
    expect(resolveMark(marks, 'web3', 'web2').graded).toEqual(DEFAULT_MARKS.web2)
    expect(resolveMark(marks, 'web3', 'web2').added).toBeUndefined()
    expect(resolveMark(marks, undefined, 'web25').graded).toEqual(DEFAULT_MARKS.web25)
  })

  it('draws nothing of the provider\'s for an id its file does not hold', () => {
    expect(resolveMark(marks, 'missing', 'web25')).toEqual({ graded: DEFAULT_MARKS.web25, added: undefined })
  })

  it('falls back to Orivon\'s own look for a mark whose ink does not read', () => {
    expect(resolveMark(marks, 'faint', 'web25')).toEqual({ graded: DEFAULT_MARKS.web25, added: undefined })
    expect(resolveMark(marks, undefined, 'web2').graded).toEqual(DEFAULT_MARKS.web2)
  })

  it('gives a style of the values that draw it and nothing else', () => {
    expect(Object.keys(resolveMark(marks, 'audited', 'web3').graded).sort()).toEqual(['icon', 'id', 'ink', 'label', 'note', 'tone'])
    expect(Object.keys(resolveMark(marks, 'audited', 'web3').added ?? {}).sort()).toEqual(['icon', 'id', 'ink', 'label', 'note', 'tone'])
  })
})

/** Every surface a mark is drawn on: the page and card surfaces, the address pill and the toolbar, and the same in a private window. */
const LIGHT_SURFACES = ['#ffffff', '#f4f4f8', '#ebebf1', '#f2f2f7', '#e4e4eb', '#ece6f5']
const DARK_SURFACES = ['#17181c', '#1e1f24', '#2b2c31', '#35294b']

describe('Orivon\'s own graded marks', () => {
  it.each(Object.values(DEFAULT_MARKS))('read at 4.5:1 or more on every surface they are drawn on: $label', (look) => {
    for (const surface of LIGHT_SURFACES) expect([surface, plateContrast(look.tone, look.ink.light, surface) >= MIN_CONTRAST]).toEqual([surface, true])
    for (const surface of DARK_SURFACES) expect([surface, plateContrast(look.tone, look.ink.dark, surface) >= MIN_CONTRAST]).toEqual([surface, true])
  })

  it.each(Object.values(DEFAULT_MARKS))('read at 4.5:1 or more under the pointer too: $label', (look) => {
    for (const surface of LIGHT_SURFACES) expect([surface, plateContrast(look.tone, look.ink.light, surface, PLATE_TINTS[1]) >= MIN_CONTRAST]).toEqual([surface, true])
    for (const surface of DARK_SURFACES) expect([surface, plateContrast(look.tone, look.ink.dark, surface, PLATE_TINTS[1]) >= MIN_CONTRAST]).toEqual([surface, true])
  })
})

describe('lookOf: how the provider that judged a page draws it', () => {
  const web3 = mark({ id: 'web3', label: 'Web3', restyles: 'web3', tone: '#16a34a', ink: { light: '#14532d', dark: '#bbf7d0' } })
  const web25 = mark({ id: 'halfway', label: 'Web2.5', restyles: 'web25' })
  const set = parsed([web3, web25, mark()])

  it('restyles the graded mark of the grade the provider gave and the page shows', () => {
    expect(lookOf('P', set, undefined, 4, 4)).toEqual({ by: 'P', level: 4, graded: expect.objectContaining({ id: 'web3', label: 'Web3' }), added: undefined })
    expect(lookOf('P', set, undefined, 3, 2)?.graded?.id).toBe('halfway')
  })

  it('adds the mark the evaluation names beside the graded one, never in its place', () => {
    const look = lookOf('P', set, 'audited', 4, 4)
    expect(look?.graded?.id).toBe('web3')
    expect(look?.added?.id).toBe('audited')
  })

  it('draws a page shown at another grade than the provider gave with Orivon\'s mark, and still adds the named mark', () => {
    expect(lookOf('P', set, undefined, 4, 2)).toBeUndefined()
    expect(lookOf('P', set, 'audited', 4, 2)).toEqual({ by: 'P', level: 4, graded: undefined, added: expect.objectContaining({ id: 'audited' }) })
  })

  it('draws nothing of the provider when its set has no restyle for the grade and the evaluation names no mark', () => {
    expect(lookOf('P', set, undefined, 1, 1)).toBeUndefined()
    expect(lookOf('P', undefined, 'audited', 4, 4)).toBeUndefined()
    expect(lookOf('P', set, 'unknown', 1, 1)).toBeUndefined()
  })

  it('does not add a restyle as a second mark, nor a mark whose ink does not read', () => {
    expect(addedOf(set, 'web3')).toBeUndefined()
    const unreadable = parsed([mark({ id: 'faint', ink: { light: '#e0e0e0', dark: '#2a2a2a' }, tone: '#d0d0d0' })])
    expect(unreadable.marks[0]?.readable).toBe(false)
    expect(addedOf(unreadable, 'faint')).toBeUndefined()
    expect(restyleOf(parsed([mark({ id: 'faint', restyles: 'web3', ink: { light: '#e0e0e0', dark: '#2a2a2a' }, tone: '#d0d0d0', label: 'Web3' })]), 'web3')).toBeUndefined()
  })
})
