import { afterEach, describe, expect, it } from 'vitest'
import { schemeAppsReading, schemeAppsStated, setSchemeAppsReader } from '../scheme-apps-hook.js'

afterEach(() => { setSchemeAppsReader(async () => 0) })

describe('the count of link schemes the computer opens with Orivon', () => {
  it('is none until a reader is set', async () => {
    expect(await schemeAppsReading()).toBe(0)
  })

  it('is the reader\'s count, and a count only', async () => {
    setSchemeAppsReader(async () => 3)
    expect(await schemeAppsReading()).toBe(3)
  })

  it('reads a reader that throws, or answers something that is no count, as none', async () => {
    setSchemeAppsReader(async () => { throw new Error('no tool') })
    expect(await schemeAppsReading()).toBe(0)
    for (const answer of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', null, undefined, {}]) {
      setSchemeAppsReader(async () => answer as number)
      expect(await schemeAppsReading(), String(answer)).toBe(0)
    }
  })

  it('restates the reading: a reader that knows more cannot put it in a report', () => {
    expect(schemeAppsStated(2)).toBe(2)
    expect(schemeAppsStated(['fixproto'])).toBe(0)
    expect(schemeAppsStated('fixproto')).toBe(0)
  })
})
