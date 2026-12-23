import { describe, expect, it } from 'vitest'
import { localAddresses } from '../local-addresses.js'

const card = (address: string, family: 'IPv4' | 'IPv6', internal = false) => ({
  address, family, internal, netmask: '255.255.255.0', mac: 'aa:bb:cc:dd:ee:ff', cidr: null, scopeid: 0
}) as never

describe('localAddresses', () => {
  it('gives each address and its family, and nothing else about the card', () => {
    const found = localAddresses({ eth0: [card('192.168.1.20', 'IPv4')] })
    expect(found).toEqual([{ address: '192.168.1.20', family: 'IPv4' }])
  })

  // Nothing of orivon.net can be reached over IPv6, and a global IPv6 address
  // is the computer's public one, the same on every site.
  it('leaves every IPv6 address out', () => {
    const found = localAddresses({
      eth0: [card('2001:db8::aa:bbff:fecc:ddee', 'IPv6'), card('fd00::2', 'IPv6'), card('fe80::1%eth0', 'IPv6'), card('169.254.3.4', 'IPv4')]
    })
    expect(found).toEqual([{ address: '169.254.3.4', family: 'IPv4' }])
  })

  it('leaves loopback out and lists an address once', () => {
    const found = localAddresses({
      lo: [card('127.0.0.1', 'IPv4', true), card('::1', 'IPv6', true)],
      odd: [card('127.0.1.1', 'IPv4')],
      a: [card('10.0.0.2', 'IPv4')],
      b: [card('10.0.0.2', 'IPv4')]
    })
    expect(found).toEqual([{ address: '10.0.0.2', family: 'IPv4' }])
  })

  it('reads this computer when given no cards', () => {
    expect(localAddresses().every((entry) => entry.address !== '127.0.0.1')).toBe(true)
  })
})
