import { describe, expect, it } from 'vitest'
import { reachableAddresses } from '../local-addresses.js'
import type { InterfaceAddress, InterfaceTable } from '../local-addresses.js'

const MAC = 'a4:00:11:22:33:44'

function card (address: string, extra: Partial<InterfaceAddress> = {}): InterfaceAddress {
  return { address, family: address.includes(':') ? 'IPv6' : 'IPv4', internal: false, mac: MAC, netmask: address.includes(':') ? 'ffff:ffff:ffff:ffff::' : '255.255.255.0', ...extra }
}

const listed = (table: InterfaceTable): string[] => reachableAddresses(table).map((one) => one.address)

describe('reachableAddresses', () => {
  it('lists a card\'s private, public and unique local addresses, with family, and no name or hardware address', () => {
    const answer = reachableAddresses({ eth0: [card('192.168.1.20'), card('2a00:1450:4001::8a2e'), card('fd12:3456::9')] })
    expect(answer).toEqual([
      { address: '192.168.1.20', family: 'IPv4' },
      { address: '2a00:1450:4001::8a2e', family: 'IPv6' },
      { address: 'fd12:3456::9', family: 'IPv6' }
    ])
    expect(JSON.stringify(answer)).not.toContain('eth0')
    expect(JSON.stringify(answer)).not.toContain(MAC)
  })

  it('leaves out loopback, link-local, unspecified, multicast, mapped, translated, 6to4, Teredo, carrier NAT and zoned addresses', () => {
    expect(listed({
      lo: [card('127.0.0.1', { internal: true }), card('::1', { internal: true })],
      eth0: [
        card('127.0.0.5'), card('169.254.3.4'), card('0.0.0.0'), card('224.0.0.1'), card('100.101.102.103'),
        card('fe80::1'), card('fe80::1%eth0'), card('::'), card('ff02::1'), card('::ffff:192.168.1.2'),
        card('64:ff9b::808:808'), card('2002:c0a8:101::1'), card('2001:0:1234::1')
      ]
    })).toEqual([])
  })

  it('leaves out an IPv6 address built from a hardware address (EUI-64)', () => {
    expect(listed({ eth0: [card('2a00:1450::a600:11ff:fe22:3344'), card('fd00::1:2:3:4')] })).toEqual(['fd00::1:2:3:4'])
  })

  it('leaves out tunnels, which have no hardware address, and a point-to-point mask', () => {
    expect(listed({
      mytunnel: [card('10.8.0.2', { mac: '00:00:00:00:00:00' })],
      eth1: [card('10.9.0.2', { netmask: '255.255.255.255' })]
    })).toEqual([])
  })

  it('leaves out virtual cards and VPN adapters by name, and keeps the real network bridge', () => {
    const names = ['tun0', 'tap0', 'utun3', 'wg0', 'ppp0', 'tailscale0', 'zt7nnn', 'docker0', 'br-0123456789ab', 'veth12ab', 'virbr0', 'vmnet8', 'vboxnet0', 'bridge100', 'nordlynx', 'vEthernet (WSL)', 'VMware Network Adapter VMnet8', 'VirtualBox Host-Only Network', 'Tailscale', 'OpenVPN TAP-Windows6', 'WireGuard Tunnel', 'Cloudflare WARP']
    for (const name of names) expect(listed({ [name]: [card('10.1.2.3')] }), name).toEqual([])
    for (const name of ['eth0', 'enp3s0', 'wlp2s0', 'en0', 'br0', 'bond0', 'Ethernet', 'Wi-Fi']) expect(listed({ [name]: [card('10.1.2.3')] }), name).toEqual(['10.1.2.3'])
  })

  it('lists each address once and no more than 32', () => {
    expect(listed({ eth0: [card('10.0.0.1')], eth1: [card('10.0.0.1')] })).toEqual(['10.0.0.1'])
    expect(listed({ eth0: Array.from({ length: 50 }, (_, i) => card(`10.0.1.${String(i)}`)) })).toHaveLength(32)
  })
})
