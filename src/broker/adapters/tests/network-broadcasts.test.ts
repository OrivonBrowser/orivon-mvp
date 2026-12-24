import { networkInterfaces } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { networkBroadcastCheck } from '../network-broadcasts.js'

const v4 = (address: string, netmask: string) => ({ family: 'IPv4', address, netmask })

describe('networkBroadcastCheck', () => {
  it('names the last and the first address of each network this computer is on, and no other', () => {
    const isBroadcast = networkBroadcastCheck({
      interfaces: () => ({ wlan0: [v4('192.168.1.42', '255.255.255.0'), { family: 'IPv6', address: 'fd00::5', netmask: 'ffff:ffff:ffff:ffff::' }], docker0: [v4('172.17.0.1', '255.255.0.0')], gone: undefined })
    })
    for (const address of ['192.168.1.255', '192.168.1.0', '172.17.255.255', '172.17.0.0']) expect(isBroadcast(address), address).toBe(true)
    for (const address of ['192.168.1.42', '192.168.1.1', '192.168.1.254', '192.168.2.255', '172.17.0.255', 'fd00::5', 'fd00::ffff']) expect(isBroadcast(address), address).toBe(false)
  })

  it('reads a network by its real mask, not by the last octet', () => {
    const isBroadcast = networkBroadcastCheck({ interfaces: () => ({ eth0: [v4('10.0.5.130', '255.255.255.192')] }) })
    expect(isBroadcast('10.0.5.191')).toBe(true)
    expect(isBroadcast('10.0.5.128')).toBe(true)
    expect(isBroadcast('10.0.5.255')).toBe(false)
  })

  it('finds no broadcast on a link of one or two addresses', () => {
    const isBroadcast = networkBroadcastCheck({ interfaces: () => ({ tun0: [v4('10.8.0.2', '255.255.255.255')], ppp0: [v4('10.9.0.0', '255.255.255.254')] }) })
    for (const address of ['10.8.0.2', '10.9.0.0', '10.9.0.1']) expect(isBroadcast(address), address).toBe(false)
  })

  it('reads the interfaces again after a few seconds, not for every datagram', () => {
    let now = 1_000
    const interfaces = vi.fn(() => ({ wlan0: [v4('192.168.1.42', '255.255.255.0')] }))
    const isBroadcast = networkBroadcastCheck({ interfaces, now: () => now })
    for (let sent = 0; sent < 100; sent += 1) isBroadcast('192.168.1.5')
    expect(interfaces).toHaveBeenCalledTimes(1)
    interfaces.mockReturnValue({ wlan0: [v4('10.1.1.7', '255.255.255.0')] })
    now += 5_000
    expect(isBroadcast('10.1.1.255')).toBe(true)
    expect(isBroadcast('192.168.1.255')).toBe(false)
    expect(interfaces).toHaveBeenCalledTimes(2)
  })

  it('calls every address a broadcast while the interfaces cannot be read, and reads them again next time', () => {
    const interfaces = vi.fn(() => { throw new Error('uv_interface_addresses') })
    const isBroadcast = networkBroadcastCheck({ interfaces })
    expect(isBroadcast('192.168.1.5')).toBe(true)
    expect(isBroadcast('192.168.1.5')).toBe(true)
    expect(interfaces).toHaveBeenCalledTimes(2)
  })

  it('takes this computer\'s own addresses for devices, over its real interfaces', () => {
    const isBroadcast = networkBroadcastCheck()
    for (const one of Object.values(networkInterfaces()).flatMap((list) => list ?? [])) expect(isBroadcast(one.address), one.address).toBe(false)
  })
})
