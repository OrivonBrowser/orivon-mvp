import { describe, expect, it } from 'vitest'
import { pendingKey } from '../tls-listen-adapter.js'

// One computer has 2^64 IPv6 addresses, so the pending cap per peer counts an
// IPv6 one by its first 64 bits.
describe('pendingKey', () => {
  it('is one key for every IPv6 address of a /64, however it is written', () => {
    const key = pendingKey('2001:db8:1:2::1')
    for (const same of ['2001:db8:1:2::2', '2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:0db8:0001:0002:abcd::', '2001:db8:1:2:0:0:0:9']) {
      expect(pendingKey(same), same).toBe(key)
    }
  })

  it('tells two /64s apart, the neighbouring one and the one behind a ::', () => {
    expect(pendingKey('2001:db8:1:3::1')).not.toBe(pendingKey('2001:db8:1:2::1'))
    expect(pendingKey('2001:db8::1')).not.toBe(pendingKey('2001:db8:0:1::1'))
  })

  it('is the whole address for a peer in the listener\'s own /64, where each computer has one or a few', () => {
    expect(pendingKey('fe80::1%eth0', 'fe80::9')).not.toBe(pendingKey('fe80::2%eth0', 'fe80::9'))
    expect(pendingKey('2001:db8:1:2::1', '2001:db8:1:2::9')).not.toBe(pendingKey('2001:db8:1:2::2', '2001:db8:1:2::9'))
    expect(pendingKey('2001:db8:1:3::1', '2001:db8:1:2::9')).toBe(pendingKey('2001:db8:1:3::2', '2001:db8:1:2::9'))
  })

  it('is the address itself for IPv4', () => {
    expect(pendingKey('192.168.1.7')).toBe('192.168.1.7')
    expect(pendingKey('192.168.1.8')).not.toBe(pendingKey('192.168.1.7'))
    expect(pendingKey(undefined)).toBeUndefined()
  })
})
