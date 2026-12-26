import type { Socket } from 'node:dgram'
import { EventEmitter } from 'node:events'
import type { NetworkInterfaceInfo } from 'node:os'
import { describe, expect, it } from 'vitest'
import { createNat64, hasOwnIpv4, NAT64_KEEP_MS, prefixFrom, ROUTE_KEEP_MS, routesIpv4, translated, untranslated } from '../nat64.js'

const entry = (address: string, internal = false): NetworkInterfaceInfo => ({ address, family: address.includes(':') ? 'IPv6' : 'IPv4', internal, netmask: '', mac: '', cidr: null }) as NetworkInterfaceInfo
const ONLY_V6 = { lo: [entry('127.0.0.1', true)], eth: [entry('2001:db8::2'), entry('169.254.3.4')] }

describe('a network with only IPv6', () => {
  it('is one with no IPv4 address beyond this computer', () => {
    expect(hasOwnIpv4(ONLY_V6)).toBe(false)
    // What 464XLAT gives a computer is an IPv4 address like any other: it needs nothing done.
    expect(hasOwnIpv4({ ...ONLY_V6, clat: [entry('192.0.0.1')] })).toBe(true)
  })

  it('shows its prefix in the address its DNS gives ipv4only.arpa', () => {
    expect(prefixFrom('64:ff9b::c000:aa')).toBe('64:ff9b:0:0:0:0')
    expect(prefixFrom('2a00:1450:122:344::192.0.0.171')).toBe('2a00:1450:122:344:0:0')
    expect(prefixFrom('64:ff9b:1::192.0.0.170')).toBe('64:ff9b:1:0:0:0')
    expect(prefixFrom('2001:db8::1')).toBeUndefined()
    // A prefix into this network itself would turn a public address into a local one.
    expect(prefixFrom('fd00::192.0.0.170')).toBeUndefined()
    expect(prefixFrom('fe80::192.0.0.170')).toBeUndefined()
  })

  it('writes an IPv4 address inside the prefix and reads it back, and leaves an IPv6 one', () => {
    const prefix = '64:ff9b:0:0:0:0'
    expect(translated('1.1.1.1', prefix)).toBe('64:ff9b:0:0:0:0:1.1.1.1')
    expect(translated('2001:db8::1', prefix)).toBe('2001:db8::1')
    expect(translated('1.1.1.1', undefined)).toBe('1.1.1.1')
    expect(untranslated('64:ff9b::101:101', prefix)).toBe('1.1.1.1')
    expect(untranslated('2001:db8::1', prefix)).toBe('2001:db8::1')
  })

  it('is looked for only where there is no IPv4, and kept a while', async () => {
    let interfaces = { ...ONLY_V6 } as Record<string, NetworkInterfaceInfo[]>
    let routed = false
    let at = 0
    let asked = 0
    const nat64 = createNat64({ interfaces: () => interfaces, routesIpv4: async () => routed, lookup6: async () => { asked += 1; return ['64:ff9b::c000:aa'] }, now: () => at })
    expect(await nat64()).toBe('64:ff9b:0:0:0:0')
    expect(await nat64()).toBe('64:ff9b:0:0:0:0')
    expect(asked).toBe(1)
    at = NAT64_KEEP_MS
    await nat64()
    expect(asked).toBe(2)
    interfaces = { eth: [entry('192.168.1.2')] }
    routed = true
    at += ROUTE_KEEP_MS
    expect(await nat64()).toBeUndefined()
    expect(asked).toBe(2)
  })

  it('is not there when the DNS gives ipv4only.arpa no IPv6 address', async () => {
    const nat64 = createNat64({ interfaces: () => ONLY_V6, routesIpv4: async () => false, lookup6: async () => { throw new Error('ENODATA') }, now: () => 0 })
    expect(await nat64()).toBeUndefined()
  })

  it('is found beside an adapter that has an IPv4 address and leads nowhere', async () => {
    const bridged = { ...ONLY_V6, docker0: [entry('172.17.0.1')] }
    const nat64 = createNat64({ interfaces: () => bridged, routesIpv4: async () => false, lookup6: async () => ['64:ff9b::c000:aa'], now: () => 0 })
    expect(await nat64()).toBe('64:ff9b:0:0:0:0')
  })

  it('keeps the routing table\'s answer a few seconds, so a node\'s hundred dials ask once', async () => {
    let listed = 0
    let at = 0
    const nat64 = createNat64({ interfaces: () => { listed += 1; return { eth: [entry('192.168.1.2')] } }, routesIpv4: async () => true, lookup6: async () => [], now: () => at })
    await Promise.all(Array.from({ length: 100 }, async () => await nat64()))
    expect(listed).toBe(1)
    at = ROUTE_KEEP_MS
    await nat64()
    expect(listed).toBe(2)
  })

  it('asks this computer\'s own routing table without failing', async () => {
    expect(typeof await routesIpv4()).toBe('boolean')
  })
})

describe('asking the routing table', () => {
  it('counts a socket that cannot be bound as a route, and closes it once', async () => {
    let closed = 0
    const socket = Object.assign(new EventEmitter(), {
      connect (this: EventEmitter) { process.nextTick(() => { this.emit('error', Object.assign(new Error('bind'), { code: 'EMFILE' })) }) },
      close () { closed += 1 }
    })
    await expect(routesIpv4(() => socket as unknown as Socket)).resolves.toBe(true)
    expect(closed).toBe(1)
  })
})
