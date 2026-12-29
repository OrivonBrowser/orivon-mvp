// The rule holds on every engine, so nothing here asks a URL parser.

import { describe, expect, it } from 'vitest'
import { isALabel } from '../a-label.js'

describe('an xn-- label', () => {
  it.each([
    ['a word with an accent', 'xn--mnchen-3ya'],
    ['Cyrillic alone', 'xn--80ak6aa92e'],
    ['a picture', 'xn--ls8h'],
    ['Chinese', 'xn--fiqs8s'],
    ['Arabic', 'xn--mgbaam7a8h'],
    ['Hindi, with marks inside', 'xn--h2brj9c'],
    ['the German sharp s', 'xn--strae-oqa'],
    ['Cherokee, written in capitals', 'xn--8-s9h']
  ])('is a real one: %s', (_, label) => { expect(isALabel(label)).toBe(true) })

  it.each([
    ['empty', 'xn--'],
    ['cut in the middle of a number', 'xn--zz'],
    ['a control character', 'xn--a'],
    ['an unassigned character', 'xn--8eb'],
    ['a mark with nothing before it', 'xn--ndb'],
    ['a compatibility form, which IDNA writes another way', 'xn--t2jzg'],
    ['letters of ASCII alone', 'xn--abc-'],
    ['a delimiter with nothing before it', 'xn---25a'],
    ['a sign Punycode has not', 'xn--m_nchen'],
    ['a number past the last character there is', 'xn--99999999'],
    ['no xn-- at all', 'example']
  ])('is none: %s', (_, label) => { expect(isALabel(label)).toBe(false) })

  it('is read in no time at its longest', () => {
    const started = performance.now()
    for (const letter of ['a', 'z', '0', '9']) isALabel(`xn--${letter.repeat(59)}`)
    expect(performance.now() - started).toBeLessThan(200)
  })
})
