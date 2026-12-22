import { getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import { afterAll, describe, expect, it } from 'vitest'
import { waitForSlowConnects } from '../node-net.js'

describe('waitForSlowConnects', () => {
  const before = getDefaultAutoSelectFamilyAttemptTimeout()
  afterAll(() => { setDefaultAutoSelectFamilyAttemptTimeout(before) })

  it('gives one address longer than a slow line\'s round trip with a lost packet, and less than a DNS query\'s whole time', () => {
    waitForSlowConnects()
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBeGreaterThan(1600)
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBeLessThan(4000)
  })
})
