// A request the hold on a network service restart lets through: one that the setting being sent again needs in order to be complete.

import { describe, expect, it } from 'vitest'
import { heldByNetworkServiceRestart, letThroughNetworkServiceHold } from '../network-service-hold.js'

describe('the requests the network service hold makes wait', () => {
  it('is every request until a kind is let through', () => {
    expect(heldByNetworkServiceRestart('https://example.com/')).toBe(true)
    expect(heldByNetworkServiceRestart('http://priming.test/')).toBe(true)
  })

  it('is every request but the kinds that were let through', () => {
    letThroughNetworkServiceHold((url) => new URL(url).hostname === 'priming.test')
    expect(heldByNetworkServiceRestart('http://priming.test/')).toBe(false)
    expect(heldByNetworkServiceRestart('https://example.com/')).toBe(true)
    letThroughNetworkServiceHold((url) => new URL(url).hostname === 'other.test')
    expect(heldByNetworkServiceRestart('http://other.test/x')).toBe(false)
    expect(heldByNetworkServiceRestart('http://priming.test/')).toBe(false)
    expect(heldByNetworkServiceRestart('https://example.com/')).toBe(true)
  })
})
