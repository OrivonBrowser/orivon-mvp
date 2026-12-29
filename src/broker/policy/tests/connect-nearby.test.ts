import { describe, expect, it } from 'vitest'
import { checkConnect, connectStillAuthorised } from '../connect.js'
import { checkRoutedConnect } from '../connect-routed.js'
import { onThisNetwork } from '../local-addresses.js'
import type { InterfaceTable } from '../local-addresses.js'
import { PUBLIC_A, PUBLIC_V6, allowedAddresses, noResolution, resolverFor } from './connect.test-helpers.js'

const HELD_V4 = '203.0.113.7'
const HELD_V6 = '2a00:1450:4001:82f::10'
const SAME_LINK = '2a00:1450:4001:82f:aaaa:bbbb:cccc:dddd'
const OTHER_LINK = '2a00:1450:4001:830::1'

const TABLE: InterfaceTable = {
  eth0: [
    { address: HELD_V4, family: 'IPv4', internal: false, mac: 'aa:bb:cc:dd:ee:ff', netmask: '255.255.255.0' },
    { address: HELD_V6, family: 'IPv6', internal: false, mac: 'aa:bb:cc:dd:ee:ff', netmask: 'ffff:ffff:ffff:ffff::' }
  ],
  // A tunnel that claims every address says nothing about who is near.
  wg0: [{ address: '2a01:4f8::1', family: 'IPv6', internal: false, mac: '00:00:00:00:00:00', netmask: '::' }]
}
const near = onThisNetwork(TABLE)

describe('an address this computer holds, or on a network one of its cards is on', () => {
  it.each([HELD_V4, HELD_V6, SAME_LINK, '2a01:4f8::1', `::ffff:${HELD_V4}`])('%s is near', (address) => {
    expect(near(address)).toBe(true)
  })

  it.each([PUBLIC_A, PUBLIC_V6, OTHER_LINK, '203.0.113.8'])('%s is not', (address) => {
    expect(near(address)).toBe(false)
  })

  it('is not reached by a wildcard, however it is asked for', async () => {
    for (const address of [HELD_V4, HELD_V6, SAME_LINK]) {
      expect((await checkConnect(['*:*'], address, 80, noResolution, undefined, { near })).allowed).toBe(false)
      expect((await checkConnect(['*:*'], 'a.example', 80, resolverFor({ 'a.example': [address] }), undefined, { near })).allowed).toBe(false)
      expect((await checkRoutedConnect(['*:*'], address, 80, near)).allowed).toBe(false)
      expect(connectStillAuthorised(['*:*'], address, address, 80, { near })).toBe(false)
    }
  })

  it('is not reached by a name the grant writes out either', async () => {
    const decision = await checkConnect(['a.example:80'], 'a.example', 80, resolverFor({ 'a.example': [SAME_LINK] }), undefined, { near })
    expect(decision.allowed).toBe(false)
  })

  it('is reached by a pattern that writes the address out, and everywhere else stays open', async () => {
    expect(allowedAddresses(await checkConnect([`[${HELD_V6}]:80`], HELD_V6, 80, noResolution, undefined, { near }))).toEqual([HELD_V6])
    expect(allowedAddresses(await checkConnect(['*:*'], OTHER_LINK, 80, noResolution, undefined, { near }))).toEqual([OTHER_LINK])
    expect(allowedAddresses(await checkConnect(['a.example:80'], 'a.example', 80, resolverFor({ 'a.example': [PUBLIC_A] }), undefined, { near }))).toEqual([PUBLIC_A])
  })
})
