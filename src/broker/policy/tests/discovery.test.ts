import { describe, expect, it } from 'vitest'
import { DISCOVERY_PORTS, cardArgument, cardsFor, hopLimitStaysLocal, isBroadcast, isSourceAddress, localGroup } from '../discovery.js'

const MAC = 'a4:00:11:22:33:44'
const TABLE = {
  eth0: [
    { address: '192.168.1.20', family: 'IPv4', internal: false, mac: MAC, netmask: '255.255.255.0', scopeid: 0 },
    { address: 'fd00::20', family: 'IPv6', internal: false, mac: MAC, netmask: 'ffff:ffff:ffff:ffff::', scopeid: 0 },
    { address: 'fe80::1234', family: 'IPv6', internal: false, mac: MAC, netmask: 'ffff:ffff:ffff:ffff::', scopeid: 7 }
  ],
  wg0: [{ address: '10.8.0.2', family: 'IPv4', internal: false, mac: MAC, netmask: '255.255.255.0' }],
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true, mac: '00:00:00:00:00:00', netmask: '255.0.0.0' }]
}

describe('localGroup', () => {
  it.each([
    ['224.0.0.251', true], ['224.0.0.1', true], ['224.0.1.187', false], ['239.255.255.250', false], ['232.1.2.3', false],
    ['ff02::fb', true], ['ff01::1', true], ['FF02::C', true], ['ff05::c', false], ['ff08::1', null], ['ff0e::1', null],
    ['224.0.2.1', null], ['233.1.1.1', null], ['238.1.1.1', null]
  ])('%s', (address, linkOnly) => {
    expect(localGroup(address)).toEqual(linkOnly === null ? null : { family: address.includes(':') ? 'IPv6' : 'IPv4', linkOnly })
  })

  it('takes only a multicast literal written without a zone', () => {
    for (const address of ['192.168.1.20', '255.255.255.255', 'ff02::fb%eth0', 'printer.local', '::ffff:224.0.0.251', '0xe00000fb', '', 'fe80::1']) {
      expect(localGroup(address), address).toBeUndefined()
    }
  })

  it('keeps a routable group to a low hop limit, and lets a link one take any', () => {
    expect(hopLimitStaysLocal({ family: 'IPv4', linkOnly: false }, 4)).toBe(true)
    expect(hopLimitStaysLocal({ family: 'IPv4', linkOnly: false }, 5)).toBe(false)
    expect(hopLimitStaysLocal({ family: 'IPv4', linkOnly: false }, undefined)).toBe(true)
    expect(hopLimitStaysLocal({ family: 'IPv4', linkOnly: true }, 255)).toBe(true)
  })
})

describe('isBroadcast', () => {
  it('knows the limited address and the directed one of a network the computer is on, and no tunnel\'s', () => {
    expect(isBroadcast('255.255.255.255', {})).toBe(true)
    expect(isBroadcast('192.168.1.255', TABLE)).toBe(true)
    for (const address of ['192.168.2.255', '10.8.0.255', '127.255.255.255', '192.168.1.20', '192.168.1.0', 'ff02::1']) {
      expect(isBroadcast(address, TABLE), address).toBe(false)
    }
  })
})

describe('the cards', () => {
  it('are every card localAddresses names, or the one holding the address given', () => {
    expect(cardsFor(TABLE, undefined).map((card) => card.name)).toEqual(['eth0'])
    expect(cardsFor(TABLE, 'fd00::20').map((card) => card.name)).toEqual(['eth0'])
    for (const address of ['10.8.0.2', '127.0.0.1', 'fe80::1234', '192.168.1.21']) expect(cardsFor(TABLE, address), address).toEqual([])
  })

  it('are named to the system by IPv4 address, or for IPv6 by name, and by index on Windows', () => {
    const [card] = cardsFor(TABLE, undefined)
    expect(cardArgument(card!, 'IPv4', 'linux')).toBe('192.168.1.20')
    expect(cardArgument(card!, 'IPv6', 'linux')).toBe('::%eth0')
    expect(cardArgument(card!, 'IPv6', 'win32')).toBe('::%7')
    expect(cardArgument({ ...card!, scopeid: undefined }, 'IPv6', 'win32')).toBeUndefined()
    expect(cardArgument({ ...card!, addresses: [] }, 'IPv4', 'linux')).toBeUndefined()
  })
})

it('takes a unicast literal of the group\'s family as a source, and shares only the discovery ports', () => {
  expect(isSourceAddress('192.168.1.9', 'IPv4')).toBe(true)
  expect(isSourceAddress('fd00::9', 'IPv6')).toBe(true)
  for (const source of ['224.0.0.1', '255.255.255.255', '0.0.0.0', 'fe80::1%eth0', 'host', '127.0.0.1']) expect(isSourceAddress(source, 'IPv4'), source).toBe(false)
  expect([...DISCOVERY_PORTS]).toEqual([1900, 3702, 5353, 6771, 21027])
})
