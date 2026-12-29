import { describe, expect, it } from 'vitest'
import { parse } from 'tldts'
import { ISO_3166_CODES } from '../iso-3166-codes.js'

const LETTERS = [...'abcdefghijklmnopqrstuvwxyz']
const PAIRS: readonly string[] = LETTERS.flatMap((first) => LETTERS.map((second) => `${first}${second}`))

const secondLetters = (first: string, from: string, to: string): readonly string[] =>
  LETTERS.slice(LETTERS.indexOf(from), LETTERS.indexOf(to) + 1).map((second) => `${first}${second}`)

const EXCEPTIONALLY_RESERVED = ['ac', 'cp', 'dg', 'ea', 'eu', 'ez', 'fx', 'ic', 'su', 'ta', 'uk', 'un']
const TRANSITIONALLY_RESERVED = ['an', 'bu', 'cs', 'nt', 'sf', 'tp', 'yu', 'zr']
const INDETERMINATELY_RESERVED = ['dy', 'ew', 'fl', 'ja', 'lf', 'pi', 'ra', 'rb', 'rc', 'rh', 'ri', 'rl', 'rm', 'rn', 'rp', 'wg', 'wl', 'wv', 'yv']
const USER_ASSIGNED = ['aa', ...secondLetters('q', 'm', 'z'), ...secondLetters('x', 'a', 'z'), 'zz']
const RESERVED_COUNT = EXCEPTIONALLY_RESERVED.length + TRANSITIONALLY_RESERVED.length + INDETERMINATELY_RESERVED.length + USER_ASSIGNED.length
const ASSIGNED_COUNT = 249

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
const runtimeNamesRegions = regionNames.of('FR') === 'France'

describe('the ISO 3166-1 alpha-2 codes no name resolver may claim', () => {
  it('holds lower-case two-letter codes only', () => {
    for (const code of ISO_3166_CODES) expect(code).toMatch(/^[a-z]{2}$/)
  })

  it.each([
    ['exceptionally reserved', EXCEPTIONALLY_RESERVED],
    ['transitionally reserved', TRANSITIONALLY_RESERVED],
    ['indeterminately reserved', INDETERMINATELY_RESERVED],
    ['user-assigned', USER_ASSIGNED]
  ])('holds every %s code', (_kind, codes) => {
    expect(codes.filter((code) => !ISO_3166_CODES.has(code))).toEqual([])
  })

  it('counts the user-assigned codes: aa, qm to qz, xa to xz and zz', () => {
    expect(USER_ASSIGNED).toHaveLength(1 + 14 + 26 + 1)
  })

  it('holds at least the 249 assigned codes and the codes ISO reserves', () => {
    expect(ISO_3166_CODES.size).toBeGreaterThanOrEqual(ASSIGNED_COUNT + RESERVED_COUNT)
  })

  it.each(['us', 'gb', 'de', 'fr', 'jp', 'cn', 'br', 'za', 'bl', 'mf', 'bq', 'eh', 'ax', 'gg', 'im', 'je', 'me', 'rs', 'ps', 'tl', 'um', 'ss', 'sx', 'cw'])('holds the assigned code %s', (code) => {
    expect(ISO_3166_CODES.has(code)).toBe(true)
  })

  it.each(['ox', 'zy', 'vx', 'ww'])('leaves %s, which no country has, out', (code) => {
    expect(ISO_3166_CODES.has(code)).toBe(false)
  })

  it('holds every two-letter top-level domain ICANN delegates', () => {
    expect(PAIRS.filter((pair) => parse(`x.${pair}`).isIcann === true && !ISO_3166_CODES.has(pair))).toEqual([])
  })

  it('holds every region the runtime names, among all 676 two-letter pairs', (context) => {
    if (!runtimeNamesRegions) context.skip('this runtime has no ICU region names, so the codes cannot be read back from it')
    const named = PAIRS.filter((pair) => regionNames.of(pair.toUpperCase()) !== pair.toUpperCase())
    expect(named.length).toBeGreaterThanOrEqual(ASSIGNED_COUNT)
    expect(named.filter((pair) => !ISO_3166_CODES.has(pair))).toEqual([])
  })
})
