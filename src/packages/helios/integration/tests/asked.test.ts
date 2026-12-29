// The number of pages asked for, as the hidden page reads it.
import { describe, expect, it } from 'vitest'
import { ASKED_VALUE, SIGNED_IN_VALUE, askedSince } from '../asked.js'

const lent = (count: () => string | undefined, status = 200) => async () => ({ status, json: async () => ({ values: { [ASKED_VALUE]: count() } }) })

describe('whether a page was asked for since the last look', () => {
  it('is not at the first look, is once the number has risen, and not again until it rises', async () => {
    let count = 3
    const asked = askedSince(lent(() => String(count)))
    expect(await asked()).toBe(false)
    expect(await asked()).toBe(false)
    count = 5
    expect(await asked()).toBe(true)
    expect(await asked()).toBe(false)
  })

  it('reads the number it is named, and no other', async () => {
    let signIns = 0
    const signedIn = askedSince(async () => ({ status: 200, json: async () => ({ values: { [ASKED_VALUE]: '9', [SIGNED_IN_VALUE]: String(signIns) } }) }), SIGNED_IN_VALUE)
    expect(await signedIn()).toBe(false)
    signIns = 1
    expect(await signedIn()).toBe(true)
  })

  it('is not when nothing is lent, or the answer cannot be read', async () => {
    for (const ask of [lent(() => '1', 404), lent(() => undefined), async () => { throw new TypeError('no') }]) {
      const asked = askedSince(ask)
      expect([await asked(), await asked()]).toEqual([false, false])
    }
  })
})
