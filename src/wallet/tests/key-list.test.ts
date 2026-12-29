import { describe, expect, it } from 'vitest'
import { indexOnTemplate, keyListCovers, keyListMatches, keyListsOverlap, parseKeyPattern, parsePath, parseTemplate, pathForIndex, templatesCollide } from '../key-list.js'
import { READ_PATH_SPELLINGS, REFUSED_PATH_SPELLINGS } from './path-spellings.js'

/** [key list, path, matches]. The mnemonic Account's `m/{*}` must reach every coin's subtree. */
const MATCHES: ReadonlyArray<readonly [readonly string[], string, boolean]> = [
  // {*} spans one or more trailing segments, hardened ones included
  [['m/{*}'], 'm/44\'/60\'/0\'/0/5', true],
  [['m/{*}'], 'm/84\'/0\'/0\'/1/3', true],
  [['m/{*}'], 'm/44\'/1237\'/7\'/0/0', true],
  [['m/{*}'], 'm/0', true],
  [['m/{*}'], 'm', false],
  [['m/44\'/60\'/{*}'], 'm/44\'/60\'/0\'/0/5', true],
  [['m/44\'/60\'/{*}'], 'm/44\'/60\'/0', true],
  [['m/44\'/60\'/{*}'], 'm/44\'/60\'', false],
  [['m/44\'/60\'/{*}'], 'm/44\'/61\'/0\'/0/5', false],
  [['m/44\'/60\'/{*}'], 'm/44/60/0/0/5', false],
  // {a-*} and {a-b} are one segment
  [['m/44\'/60\'/0\'/0/{0-*}'], 'm/44\'/60\'/0\'/0/0', true],
  [['m/44\'/60\'/0\'/0/{0-*}'], 'm/44\'/60\'/0\'/0/2147483647', true],
  [['m/44\'/60\'/0\'/0/{0-*}'], 'm/44\'/60\'/0\'/0/1/2', false],
  [['m/44\'/60\'/0\'/0/{0-*}'], 'm/44\'/60\'/0\'/0', false],
  [['m/44\'/60\'/0\'/0/{0-*}'], 'm/44\'/60\'/0\'/0/5\'', false],
  [['m/44\'/60\'/0\'/0/{3-*}'], 'm/44\'/60\'/0\'/0/2', false],
  [['m/44\'/60\'/0\'/0/{3-*}'], 'm/44\'/60\'/0\'/0/3', true],
  [['m/44\'/60\'/0\'/0/{0-19}'], 'm/44\'/60\'/0\'/0/19', true],
  [['m/44\'/60\'/0\'/0/{0-19}'], 'm/44\'/60\'/0\'/0/20', false],
  [['m/44\'/60\'/0\'/0/{5-5}'], 'm/44\'/60\'/0\'/0/5', true],
  // hardened ranges never match an unhardened index, nor the reverse
  [['m/44\'/60\'/{0-*}\'/0/0'], 'm/44\'/60\'/7\'/0/0', true],
  [['m/44\'/60\'/{0-*}\'/0/0'], 'm/44\'/60\'/7/0/0', false],
  [['m/44\'/60\'/0\'/0/{0-*}\''], 'm/44\'/60\'/0\'/0/9', false],
  [['m/44\'/60\'/0\'/0/{0-*}\''], 'm/44\'/60\'/0\'/0/9\'', true],
  [['m/44\'/60\'/0\'/0/0'], 'm/44\'/60\'/0\'/0/0\'', false],
  // an unhardened index at or above 2^31 is refused, never read as the hardened index it aliases
  [['m/{*}'], 'm/2147483692/0', false],
  [['m/44\'/60\'/{*}'], 'm/44\'/60\'/2147483648', false],
  [['m/44\'/60\'/0\'/0/{0-*}'], 'm/44\'/60\'/0\'/0/2147483648', false],
  [['m/2147483692'], 'm/2147483692', false],
  // a key list is a union, and an empty one matches nothing (the vault Account)
  [['m/44\'/60\'/0\'/0/{0-*}', 'm/84\'/{*}'], 'm/84\'/0\'/0\'/1/3', true],
  [['m/44\'/60\'/0\'/0/{0-*}', 'm/84\'/{*}'], 'm/86\'/0\'/0\'/1/3', false],
  [[], 'm/44\'/60\'/0\'/0/0', false],
  [[], 'm', false],
  [['m'], 'm', true],
  [['m'], 'm/0', false],
  // a pattern that is not well-formed matches nothing, and the others in the list still do
  [['m/44\'/60\'/0\'/0/{5-3}'], 'm/44\'/60\'/0\'/0/4', false],
  [['m/44\'/60\'/0\'/0/{0-2147483648}'], 'm/44\'/60\'/0\'/0/4', false],
  [['m/{*}/0'], 'm/1/0', false],
  [['m/{*}\''], 'm/1\'', false],
  [['m/{*}', 'm/{*}/0'], 'm/1/0', true],
  [['m/{a-b}'], 'm/1', false],
  [['m/{}'], 'm/1', false],
  [['m/{0-*'], 'm/1', false],
  [['M/{*}'], 'm/1', false],
  [['m/044\'/{*}'], 'm/44\'/1', false],
  [['m/44h/{*}'], 'm/44\'/1', false]
]

describe('keyListMatches', () => {
  it.each(MATCHES)('%j reads %s as %s', (keyList, path, expected) => {
    expect(keyListMatches(keyList, path)).toBe(expected)
  })

  it.each(REFUSED_PATH_SPELLINGS)('never matches the spelling %j under the widest pattern', (path) => {
    expect(keyListMatches(['m/{*}', 'm'], path)).toBe(false)
  })
})

describe('parsePath', () => {
  it.each(REFUSED_PATH_SPELLINGS)('refuses %j', (text) => {
    expect(parsePath(text)).toBeNull()
  })

  it.each(READ_PATH_SPELLINGS)('reads %s', (text, segments) => {
    expect(parsePath(text)).toEqual(segments.map(([index, hardened]) => ({ index, hardened })))
  })

  it('refuses text that is not a string', () => {
    expect(parsePath(undefined as unknown as string)).toBeNull()
    expect(parsePath(5 as unknown as string)).toBeNull()
  })
})

describe('parseKeyPattern', () => {
  it('takes {*} only as the last segment', () => {
    expect(parseKeyPattern('m/44\'/{*}')).not.toBeNull()
    expect(parseKeyPattern('m/{*}/0')).toBeNull()
    expect(parseKeyPattern('m/{*}/{*}')).toBeNull()
  })

  it('refuses a pattern longer than the depth and the length bounds', () => {
    expect(parseKeyPattern(`m${'/1'.repeat(256)}`)).toBeNull()
    expect(parseKeyPattern(`m${'/1'.repeat(200)}`)).toBeNull()
  })

  it('refuses a range that runs backwards or past the index space', () => {
    expect(parseKeyPattern('m/{5-3}')).toBeNull()
    expect(parseKeyPattern('m/{0-2147483648}')).toBeNull()
    expect(parseKeyPattern('m/{0-2147483647}')).not.toBeNull()
  })
})

describe('keyListCovers', () => {
  const ETH = ['m/44\'/60\'/{*}']

  it.each([
    ['m/44\'/60\'/0\'/0/{i}', true],
    ['m/44\'/60\'/{i}\'/0/0', true],
    ['m/44\'/60\'/0\'/{i}', true],
    ['m/44\'/1237\'/{i}\'/0/0', false],
    ['m/84\'/0\'/0\'/0/{i}', false],
    ['m/44\'/61\'/0\'/0/{i}', false],
    ['m/{i}\'/60\'/0\'/0/0', false]
  ])('%s inside m/44\'/60\'/{*} is %s', (template, expected) => {
    const parsed = parseTemplate(template)
    expect(parsed).not.toBeNull()
    expect(keyListCovers(ETH, parsed?.pattern ?? { fixed: [], open: false })).toBe(expected)
  })

  it('does not place a template inside a list that holds it only as a union of two patterns', () => {
    const parsed = parseTemplate('m/44\'/60\'/0\'/0/{i}')
    expect(keyListCovers(['m/44\'/60\'/0\'/0/{0-9}', 'm/44\'/60\'/0\'/0/{10-*}'], parsed?.pattern ?? { fixed: [], open: false })).toBe(false)
  })

  it('places a template inside the Ledger style key list and not outside it', () => {
    const ledger = ['m/44\'/60\'/{0-*}\'/0/0']
    expect(keyListCovers(ledger, parseTemplate('m/44\'/60\'/{i}\'/0/0')?.pattern ?? { fixed: [], open: false })).toBe(true)
    expect(keyListCovers(ledger, parseTemplate('m/44\'/60\'/0\'/0/{i}')?.pattern ?? { fixed: [], open: false })).toBe(false)
  })

  it('keeps an open pattern inside an open pattern only when its tail starts no earlier', () => {
    const wide = parseKeyPattern('m/44\'/{*}')
    const narrow = parseKeyPattern('m/44\'/60\'/{*}')
    expect(wide).not.toBeNull()
    expect(narrow).not.toBeNull()
    if (wide === null || narrow === null) return
    expect(keyListCovers(['m/44\'/{*}'], narrow)).toBe(true)
    expect(keyListCovers(['m/44\'/60\'/{*}'], wide)).toBe(false)
    expect(keyListCovers(['m/{*}'], wide)).toBe(true)
  })

  it('covers nothing with an empty list', () => {
    expect(keyListCovers([], parseTemplate('m/44\'/60\'/0\'/0/{i}')?.pattern ?? { fixed: [], open: false })).toBe(false)
  })
})

describe('keyListsOverlap', () => {
  it.each([
    [['m/{*}'], ['m/44\'/60\'/{*}'], true],
    [['m/44\'/60\'/{0-*}\'/0/0'], ['m/44\'/60\'/{*}'], true],
    [['m/44\'/60\'/{0-*}\'/0/0'], ['m/84\'/{*}'], false],
    [['m/44\'/60\'/0\'/0/{0-5}'], ['m/44\'/60\'/0\'/0/{6-9}'], false],
    [['m/44\'/60\'/0\'/0/{0-5}'], ['m/44\'/60\'/0\'/0/{5-9}'], true],
    [['m/44\'/60\'/0\'/0/{0-*}'], ['m/44\'/60\'/0\'/0/{0-*}\''], false],
    [['m/44\'/{*}'], ['m/44\'/60\'/{*}'], true],
    [['m/44\'/60\'/{*}'], ['m/44\'/60\'/0\'/0/5'], true],
    [['m/44\'/60\'/{*}'], ['m/44\'/60\''], false],
    [['m'], ['m/{*}'], false],
    [[], ['m/{*}'], false],
    [['m/{*}'], [], false],
    [['m/{5-3}'], ['m/{*}'], false]
  ])('%j and %j overlap: %s', (a, b, expected) => {
    expect(keyListsOverlap(a, b)).toBe(expected)
  })
})

describe('parseTemplate and pathForIndex', () => {
  it('reads exactly one {i}, plain or hardened, and nothing else', () => {
    expect(parseTemplate('m/44\'/60\'/0\'/0/{i}')).not.toBeNull()
    expect(parseTemplate('m/44\'/60\'/{i}\'/0/0')).not.toBeNull()
    expect(parseTemplate('m/44\'/60\'/0\'/0/0')).toBeNull()
    expect(parseTemplate('m/44\'/60\'/{i}\'/0/{i}')).toBeNull()
    expect(parseTemplate('m/44\'/60\'/0\'/0/{0-*}')).toBeNull()
    expect(parseTemplate('m/44\'/60\'/{*}')).toBeNull()
    expect(parseTemplate('m/44\'/60\'/0\'/0/{i}x')).toBeNull()
    expect(parseTemplate('m/44\'/60\'/0\'/0/{I}')).toBeNull()
  })

  it('fills the index in, and refuses one outside the index space', () => {
    const plain = parseTemplate('m/44\'/60\'/0\'/0/{i}')
    const hardened = parseTemplate('m/44\'/60\'/{i}\'/0/0')
    if (plain === null || hardened === null) throw new Error('template not read')
    expect(pathForIndex(plain, 7)).toBe('m/44\'/60\'/0\'/0/7')
    expect(pathForIndex(hardened, 7)).toBe('m/44\'/60\'/7\'/0/0')
    expect(pathForIndex(plain, 2147483647)).toBe('m/44\'/60\'/0\'/0/2147483647')
    expect(pathForIndex(plain, 2147483648)).toBeNull()
    expect(pathForIndex(plain, -1)).toBeNull()
    expect(pathForIndex(plain, 1.5)).toBeNull()
    expect(pathForIndex(plain, Number.NaN)).toBeNull()
  })

  it('reads the index back from a path the template gives, and none from any other', () => {
    const plain = parseTemplate('m/44\'/60\'/0\'/0/{i}')
    const hardened = parseTemplate('m/44\'/60\'/{i}\'/0/0')
    if (plain === null || hardened === null) throw new Error('template not read')
    expect(indexOnTemplate(plain, 'm/44\'/60\'/0\'/0/7')).toBe(7)
    expect(indexOnTemplate(hardened, 'm/44\'/60\'/7\'/0/0')).toBe(7)
    for (const path of ['m/44\'/60\'/0\'/1/7', 'm/44\'/60\'/0\'/0/7\'', 'm/44\'/60\'/0\'/0', 'm/44\'/60\'/0\'/0/7/0', 'm', 'not a path']) expect(indexOnTemplate(plain, path)).toBeNull()
  })

  it('writes a path every reader reads back the same way', () => {
    const plain = parseTemplate('m/44\'/60\'/0\'/0/{i}')
    if (plain === null) throw new Error('template not read')
    const path = pathForIndex(plain, 12)
    expect(keyListMatches(['m/44\'/60\'/0\'/0/{0-*}'], path ?? '')).toBe(true)
    expect(parsePath(path ?? '')).toEqual([{ index: 44, hardened: true }, { index: 60, hardened: true }, { index: 0, hardened: true }, { index: 0, hardened: false }, { index: 12, hardened: false }])
  })
})

describe('templatesCollide', () => {
  const templateOf = (text: string): NonNullable<ReturnType<typeof parseTemplate>> => {
    const template = parseTemplate(text)
    if (template === null) throw new Error(`template not read: ${text}`)
    return template
  }
  /** [one template, another, whether they hand two different indexes one path]. */
  const CASES: ReadonlyArray<readonly [string, string, boolean]> = [
    // the same slot in the same place: one path is always the same index on both, which a single counter keeps with one group
    ['m/44\'/60\'/0\'/0/{i}', 'm/44\'/60\'/0\'/0/{i}', false],
    // the built-in lists meet at index 0 of both, and an index belongs to one group
    ['m/44\'/60\'/0\'/0/{i}', 'm/44\'/60\'/{i}\'/0/0', false],
    ['m/44\'/60\'/{i}\'/0/0', 'm/44\'/60\'/0\'/0/{i}', false],
    // different depth, different literal, different hardening: no common path
    ['m/44\'/60\'/0\'/0/{i}', 'm/44\'/60\'/0\'/{i}', false],
    ['m/44\'/60\'/0\'/0/{i}', 'm/44\'/60\'/0\'/1/{i}', false],
    ['m/44\'/60\'/0\'/0/{i}', 'm/44\'/61\'/0\'/0/{i}', false],
    ['m/44\'/60\'/0\'/0/{i}', 'm/44\'/60\'/0\'/0/{i}\'', false],
    ['m/44\'/60\'/0\'/1/{i}', 'm/44\'/60\'/{i}\'/0/0', false],
    // index 0 of one is index 1 of the other: two groups would share the address
    ['m/44\'/60\'/1\'/0/{i}', 'm/44\'/60\'/{i}\'/0/0', true],
    ['m/44\'/60\'/{i}\'/0/0', 'm/44\'/60\'/1\'/0/{i}', true],
    ['m/44\'/60\'/{i}\'/0/5', 'm/44\'/60\'/0\'/0/{i}', true]
  ]
  it.each(CASES)('%s against %s: %s', (one, other, collide) => {
    expect(templatesCollide(templateOf(one), templateOf(other))).toBe(collide)
  })

  it('finds the path both give, for the fixture list that meets the Ledger Live path', () => {
    const custom = templateOf('m/44\'/60\'/1\'/0/{i}')
    const ledger = templateOf('m/44\'/60\'/{i}\'/0/0')
    expect(pathForIndex(custom, 0)).toBe(pathForIndex(ledger, 1))
    expect(templatesCollide(custom, ledger)).toBe(true)
  })
})
