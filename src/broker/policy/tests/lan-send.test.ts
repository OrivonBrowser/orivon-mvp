import { describe, expect, it, vi } from 'vitest'
import { classifyAddress, privateNetworkAddress } from '../address.js'
import { checkConnect } from '../connect.js'
import { isClosedLanPort, lanAuthorises, lanLiteral, lanPortRejection } from '../lan-send.js'
import { RESERVED_PORTS } from '../reserved-ports.js'
import { IPV4_ENCODINGS, IPV4_RANGES, IPV6_EMBEDDED_V4, IPV6_RANGES, PUBLIC } from './address-vectors.js'

// What a `udp.send.lan` grant reaches, over the same vectors the address classes are tested with. A wrong answer here
// is silent: the datagram leaves, and nothing downstream looks at it again.

const ANY_PORT = ['*']
const PEER_PORT = 49_737
const noBroadcast = (): boolean => false
const reaches = (address: string, port = PEER_PORT): boolean => lanAuthorises(ANY_PORT, address, port, noBroadcast)
const literal = (address: string, port = PEER_PORT): string | null => lanLiteral(ANY_PORT, address, port, noBroadcast)

describe('the addresses a local-network grant reaches', () => {
  it.each([
    ['10.0.0.0', 'RFC 1918 10/8 first'],
    ['10.255.255.254', 'RFC 1918 10/8, near its end'],
    ['172.16.0.1', 'RFC 1918 172.16/12 first'],
    ['172.31.255.254', 'RFC 1918 172.16/12, near its end'],
    ['192.168.1.1', 'the home router'],
    ['192.168.255.254', 'RFC 1918 192.168/16, near its end'],
    ['fc00::1', 'unique local, the unassigned half'],
    ['fd12:3456:789a:1::1', 'unique local'],
    ['fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'unique local last'],
    ['::ffff:192.168.1.5', 'a private address, IPv4-mapped'],
    ['::ffff:10.0.0.5', 'a private address, IPv4-mapped']
  ])('%s (%s)', (address) => {
    expect(reaches(address)).toBe(true)
    expect(literal(address)).toBe(address)
  })

  // Every row of the class tables, both edges of every range among them: only the class `private` may pass, and of it
  // only what names a device on this network rather than one behind a translator.
  const TRANSLATED = ['2002:c0a8:101::']
  it.each([...IPV4_RANGES, ...IPV4_ENCODINGS, ...IPV6_RANGES, ...IPV6_EMBEDDED_V4, ...PUBLIC])('$addr ($cls: $why) passes only when it is a private address', ({ addr, cls }) => {
    expect(reaches(addr)).toBe(cls === 'private' && !TRANSLATED.includes(addr))
  })
})

describe('the addresses a local-network grant never reaches', () => {
  it.each([
    ['127.0.0.1', 'loopback'], ['127.8.8.8', 'the rest of loopback'], ['::1', 'IPv6 loopback'], ['::ffff:127.0.0.1', 'loopback, IPv4-mapped'],
    ['169.254.169.254', 'the metadata service of a cloud'], ['169.254.1.1', 'link-local'], ['::ffff:169.254.169.254', 'the metadata service, IPv4-mapped'],
    ['fe80::1', 'IPv6 link-local'], ['fe80::1%eth0', 'IPv6 link-local with a zone'], ['febf::1', 'IPv6 link-local, near its end'],
    ['224.0.0.251', 'multicast (mDNS)'], ['239.255.255.250', 'multicast (SSDP)'], ['::ffff:224.0.0.251', 'multicast, IPv4-mapped'], ['ff02::fb', 'IPv6 multicast'],
    ['255.255.255.255', 'broadcast'], ['::ffff:255.255.255.255', 'broadcast, IPv4-mapped'],
    ['0.0.0.0', 'unspecified'], ['::', 'IPv6 unspecified'], ['::ffff:0.0.0.0', 'unspecified, IPv4-mapped'],
    ['100.64.0.1', 'carrier-grade NAT'], ['100.127.255.254', 'carrier-grade NAT, near its end'], ['::ffff:100.64.0.1', 'carrier-grade NAT, IPv4-mapped'],
    ['93.184.216.34', 'a public address'], ['2606:4700::1111', 'a public IPv6 address'], ['::ffff:93.184.216.34', 'a public address, IPv4-mapped'],
    ['fec0::1', 'deprecated site-local'], ['fd00:ec2::254', 'a cloud metadata service at a unique local address'], ['fd00:0ec2:0:0::254', 'the same, written out'],
    ['fd20:ce::254', 'another cloud metadata service'], ['2002:c0a8:0105::', 'a private address inside 6to4'], ['64:ff9b::192.168.1.5', 'a private address inside NAT64'],
    ['::192.168.1.5', 'a private address in the deprecated IPv4-compatible form'], ['fd00::1%eth0', 'unique local with a zone'],
    ['router.lan', 'a name'], ['localhost', 'the name of this computer'], ['', 'nothing'], ['192.168.1', 'a short form']
  ])('%s (%s)', (address) => {
    expect(literal(address)).toBeNull()
    // A short form is a private address to classifyAddress; a resolver never answers one, and a request may not be one.
    if (address !== '192.168.1') expect(reaches(address)).toBe(false)
  })

  it('refuses a private address the app wrote in an encoding only a machine reads, as every other grant does', () => {
    for (const spelled of ['3232235781', '0xc0a80105', '0300.0250.1.5', '192.168.261', '192.168.001.005']) {
      expect(classifyAddress(spelled), spelled).toBe('private')
      expect(literal(spelled), spelled).toBeNull()
    }
  })

  it('refuses the broadcast address of a network this computer is on, IPv4-mapped too, and asks with one spelling', () => {
    const asked: string[] = []
    const isBroadcast = (address: string): boolean => { asked.push(address); return address === '192.168.1.255' }
    expect(lanLiteral(ANY_PORT, '192.168.1.255', PEER_PORT, isBroadcast)).toBeNull()
    expect(lanLiteral(ANY_PORT, '::ffff:192.168.1.255', PEER_PORT, isBroadcast)).toBeNull()
    expect(lanLiteral(ANY_PORT, '::ffff:c0a8:01ff', PEER_PORT, isBroadcast)).toBeNull()
    expect(asked).toEqual(['192.168.1.255', '192.168.1.255', '192.168.1.255'])
    expect(lanLiteral(ANY_PORT, '192.168.1.254', PEER_PORT, isBroadcast)).toBe('192.168.1.254')
  })

  it('authorises nothing where nothing can say what a broadcast address is', () => {
    expect(lanAuthorises(ANY_PORT, '192.168.1.5', PEER_PORT, undefined)).toBe(false)
    expect(lanLiteral(ANY_PORT, '192.168.1.5', PEER_PORT, undefined)).toBeNull()
  })
})

describe('the ports of a local-network grant', () => {
  it('never reaches a port below 1024, a port closed to broad grants, or the one a router takes orders on', () => {
    for (const port of [0, 1, 53, 67, 69, 161, 1023, 5351, ...RESERVED_PORTS]) {
      expect(isClosedLanPort(port), String(port)).toBe(true)
      for (const ports of [['*'], [String(port)], ['1-65535']]) {
        expect(lanAuthorises(ports, '192.168.1.1', port, noBroadcast), `${ports.join()} at ${String(port)}`).toBe(false)
        expect(lanLiteral(ports, '192.168.1.1', port, noBroadcast), `${ports.join()} at ${String(port)}`).toBeNull()
      }
    }
  })

  it('reaches the granted ports and no other', () => {
    expect(lanAuthorises(['5683', '49152-65535'], '192.168.1.20', 5683, noBroadcast)).toBe(true)
    expect(lanAuthorises(['5683', '49152-65535'], '192.168.1.20', 49152, noBroadcast)).toBe(true)
    expect(lanAuthorises(['5683', '49152-65535'], '192.168.1.20', 65535, noBroadcast)).toBe(true)
    expect(lanAuthorises(['5683', '49152-65535'], '192.168.1.20', 5684, noBroadcast)).toBe(false)
    expect(lanAuthorises(['5683', '49152-65535'], '192.168.1.20', 49151, noBroadcast)).toBe(false)
  })

  it.each([
    ['*', null], ['1024', null], ['5683', null], ['1024-65535', null], ['5000-6000', null],
    ['1023', 'privileged'], ['53', 'privileged'], ['1-65535', 'privileged'], ['1000-2000', 'privileged'],
    ['5351', 'closed'], ['5351-5351', 'closed'], ['3389', 'closed'], ['6697', 'closed'],
    ['', 'unreadable'], [' 5683', 'unreadable'], ['05683', 'unreadable'], ['0', 'unreadable'], ['65536', 'unreadable'], ['6000-5000', 'unreadable'],
    ['*:*', 'unreadable'], ['192.168.1.5:5683', 'unreadable'], ['lan', 'unreadable'], ['192.168.0.0/16', 'unreadable']
  ] as const)('declaring %j answers %j', (pattern, expected) => {
    expect(lanPortRejection(pattern)).toBe(expected)
  })

  it('authorises nothing for a stored list that is not a readable one', () => {
    for (const ports of [[], [''], ['*:*'], ['lan'], null, '*', [5683]]) {
      expect(lanAuthorises(ports as unknown as string[], '192.168.1.5', 5683, noBroadcast), JSON.stringify(ports)).toBe(false)
    }
    expect(lanAuthorises(Array.from({ length: 257 }, () => '*'), '192.168.1.5', 5683, noBroadcast)).toBe(false)
  })
})

describe('beside udp.send, for a name', () => {
  const lan = (address: string): boolean => reaches(address)

  it('passes a name whose answers are each a public address or a device on the network', async () => {
    const decision = await checkConnect(['*:*'], 'nas.example', PEER_PORT, async () => ['93.184.216.34', '192.168.1.5'], undefined, { alsoAuthorises: lan })
    expect(decision).toEqual({ allowed: true, addresses: ['93.184.216.34', '192.168.1.5'] })
  })

  it.each(['127.0.0.1', '169.254.169.254', '100.64.0.1', 'fe80::1', '224.0.0.251'])('refuses a name when one answer is %s, whatever the others are', async (address) => {
    const decision = await checkConnect(['*:*'], 'evil.example', PEER_PORT, async () => ['192.168.1.5', address], undefined, { alsoAuthorises: lan })
    expect(decision).toMatchObject({ allowed: false, reason: 'no-pattern-match' })
  })

  it('never resolves a name udp.send does not already let be resolved', async () => {
    const resolve = vi.fn(async () => ['192.168.1.5'])
    expect(await checkConnect(['api.example:49737'], 'what-i-stole.attacker.example', PEER_PORT, resolve, undefined, { alsoAuthorises: lan })).toMatchObject({ allowed: false })
    expect(resolve).not.toHaveBeenCalled()
  })

  it('leaves *:* at public addresses only when no local-network grant is held', async () => {
    const decision = await checkConnect(['*:*'], 'nas.example', PEER_PORT, async () => ['192.168.1.5'])
    expect(decision).toMatchObject({ allowed: false, reason: 'no-pattern-match' })
    expect(await checkConnect(['*:*'], '192.168.1.5', PEER_PORT, async () => [])).toMatchObject({ allowed: false })
  })
})

it('privateNetworkAddress answers one spelling of each address', () => {
  expect(privateNetworkAddress('::ffff:c0a8:0105')).toBe('192.168.1.5')
  expect(privateNetworkAddress('FD12:0:0:0:0:0:0:1')).toBe('fd12::1')
  expect(privateNetworkAddress('8.8.8.8')).toBeNull()
})
