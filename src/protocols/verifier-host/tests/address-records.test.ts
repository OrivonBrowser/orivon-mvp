import { describe, expect, it } from 'vitest'
import { MAX_ADDRESS_RECORDS, addressRecordsOf, ipv4Text, ipv6Text, isPublicAddress } from '../address-records.js'

describe('ipv4Text', () => {
  it.each([
    ['0.0.0.0'], ['1.2.3.4'], ['8.8.8.8'], ['10.0.0.1'], ['127.0.0.1'], ['192.168.255.255'], ['255.255.255.255'], ['100.100.100.100'], ['9.10.99.200']
  ])('takes the dotted quad %s as it is', (text) => {
    expect(ipv4Text(text)).toBe(text)
  })

  it.each([
    ['a leading zero', '01.2.3.4'], ['a leading zero at the end', '1.2.3.04'], ['a zero run', '1.2.3.00'], ['octal', '0177.0.0.1'],
    ['hexadecimal', '0x7f.0.0.1'], ['one integer', '2130706433'], ['a short form', '127.1'], ['three parts', '1.2.3'],
    ['five parts', '1.2.3.4.5'], ['an octet of 256', '256.1.1.1'], ['a last octet of 256', '1.2.3.256'], ['an octet of 999', '1.2.3.999'],
    ['a space before', ' 1.2.3.4'], ['a space after', '1.2.3.4 '], ['a newline after', '1.2.3.4\n'], ['an empty part', '1..2.3'],
    ['a sign', '1.2.3.-4'], ['a prefix length', '1.2.3.4/8'], ['a port', '1.2.3.4:80'], ['brackets', '[1.2.3.4]'], ['a zone', '1.2.3.4%eth0'],
    ['a full-width digit', '\uFF11.2.3.4'], ['an empty string', ''], ['a name', 'example.com'], ['a trailing dot', '1.2.3.4.'], ['an IPv6 address', '::1']
  ])('refuses %s: %s', (_why, text) => {
    expect(ipv4Text(text)).toBeUndefined()
  })

  it('refuses a value that is not text', () => {
    for (const value of [undefined, null, 4, {}, ['1.2.3.4']]) expect(ipv4Text(value as unknown as string)).toBeUndefined()
  })
})

describe('ipv6Text', () => {
  it.each([
    ['2001:4860:4860::8888', '2001:4860:4860::8888'],
    ['2606:4700:4700::1111', '2606:4700:4700::1111'],
    ['::', '::'],
    ['::1', '::1'],
    ['fe80::1', 'fe80::1'],
    ['2001:DB8::1', '2001:db8::1'],
    ['2001:0DB8:0000:0000:0000:0000:0000:0001', '2001:db8::1'],
    ['2a00:1450:4001:0081:0000:0000:0000:200e', '2a00:1450:4001:81::200e'],
    ['1:2:3:4:5:6:7:8', '1:2:3:4:5:6:7:8'],
    ['1:2:3:4:5:6:7::', '1:2:3:4:5:6:7:0'],
    ['::2:3:4:5:6:7:8', '0:2:3:4:5:6:7:8'],
    ['FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:FFFF', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
    ['::ffff:8.8.8.8', '::ffff:8.8.8.8'],
    ['::FFFF:8.8.8.8', '::ffff:8.8.8.8'],
    ['::ffff:808:808', '::ffff:8.8.8.8'],
    ['64:ff9b::8.8.8.8', '64:ff9b::808:808']
  ])('takes %s and gives it in its compressed lower-case form %s', (text, canonical) => {
    expect(ipv6Text(text)).toBe(canonical)
  })

  it('gives one spelling to every spelling of an address, so that a list of them holds it once', () => {
    const spellings = ['2001:db8::1', '2001:DB8::1', '2001:0db8::0001', '2001:db8:0:0:0:0:0:1', '2001:0db8:0000:0000:0000:0000:0000:0001']
    expect(new Set(spellings.map(ipv6Text)).size).toBe(1)
    expect(new Set(['::ffff:8.8.8.8', '::ffff:808:808', '0:0:0:0:0:FFFF:8.8.8.8'].map(ipv6Text)).size).toBe(1)
  })

  it.each([
    ['a zone', 'fe80::1%eth0'], ['a numeric zone', 'fe80::1%1'], ['brackets', '[::1]'], ['three colons', ':::'], ['two gaps', '1::2::3'],
    ['a group of five digits', '12345::'], ['a letter past f', 'g::1'], ['nine groups', '1:2:3:4:5:6:7:8:9'], ['seven groups and no gap', '1:2:3:4:5:6:7'],
    ['eight groups and a gap', '1:2:3:4:5:6:7:8::'], ['a leading colon', ':1:2'], ['a trailing colon', '1:2:'], ['an octal quad', '::ffff:0177.0.0.1'],
    ['a quad with a leading zero', '::ffff:08.8.8.8'], ['a quad that is not last', '::1.2.3.4:5'], ['a space before', ' ::1'], ['a space after', '::1 '],
    ['a newline after', '::1\n'], ['a prefix length', '::1/128'], ['a port', '[::1]:80'], ['an empty string', ''], ['an IPv4 address', '1.2.3.4'],
    ['a name', 'example.com'], ['a long run of zeros', `${'0'.repeat(60)}::1`], ['a full-width digit', '\uFF11::1']
  ])('refuses %s: %s', (_why, text) => {
    expect(ipv6Text(text)).toBeUndefined()
  })

  it('refuses a value that is not text', () => {
    for (const value of [undefined, null, 1, {}, ['::1']]) expect(ipv6Text(value as unknown as string)).toBeUndefined()
  })
})

describe('isPublicAddress', () => {
  const REFUSED: readonly (readonly [string, string])[] = [
    // IPv4: each range at both its edges and the address one step outside it, which is public.
    ['0.0.0.0', 'unspecified'], ['0.255.255.255', 'this network'],
    ['10.0.0.0', 'RFC 1918, first'], ['10.255.255.255', 'RFC 1918, last'],
    ['100.64.0.0', 'shared address space, first'], ['100.127.255.255', 'shared address space, last'],
    ['127.0.0.0', 'loopback, first'], ['127.0.0.1', 'loopback'], ['127.255.255.255', 'loopback, last'],
    ['169.254.0.0', 'link-local, first'], ['169.254.169.254', 'link-local, the cloud metadata address'], ['169.254.255.255', 'link-local, last'],
    ['172.16.0.0', 'RFC 1918, first'], ['172.31.255.255', 'RFC 1918, last'],
    ['192.0.0.0', 'IETF protocol assignments, first'], ['192.0.0.255', 'IETF protocol assignments, last'],
    ['192.0.2.0', 'documentation, first'], ['192.0.2.255', 'documentation, last'],
    ['192.88.99.1', 'deprecated 6to4 relay'],
    ['192.168.0.0', 'RFC 1918, first'], ['192.168.255.255', 'RFC 1918, last'],
    ['198.18.0.0', 'benchmark, first'], ['198.19.255.255', 'benchmark, last'],
    ['198.51.100.7', 'documentation'], ['203.0.113.7', 'documentation'],
    ['224.0.0.0', 'multicast, first'], ['239.255.255.255', 'multicast, last'],
    ['240.0.0.0', 'reserved, first'], ['254.255.255.255', 'reserved, last'], ['255.255.255.255', 'broadcast'],
    // IPv6.
    ['::', 'unspecified'], ['::1', 'loopback'], ['::2', 'deprecated IPv4-compatible'],
    ['fc00::', 'unique local, first'], ['fd00::1', 'unique local'], ['fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'unique local, last'],
    ['FD00::1', 'unique local, upper case'],
    ['fe80::', 'link-local, first'], ['fe80::1', 'link-local'], ['febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'link-local, last'],
    ['fec0::1', 'deprecated site-local'], ['ff00::', 'multicast, first'], ['ff02::1', 'multicast, all nodes'],
    ['2001:db8::1', 'documentation'], ['2001:DB8:ffff::1', 'documentation, upper case'], ['3fff::1', 'documentation'],
    ['2001:2::1', 'benchmark'], ['2001::1', 'Teredo'], ['100::1', 'discard-only'], ['5f00::1', 'segment routing'],
    // Addresses written inside an IPv6 address.
    ['::ffff:127.0.0.1', 'mapped loopback'], ['::ffff:7f00:1', 'mapped loopback in hexadecimal'], ['::FFFF:127.0.0.1', 'mapped loopback, upper case'],
    ['::ffff:10.1.2.3', 'mapped RFC 1918'], ['::ffff:192.168.1.1', 'mapped RFC 1918'], ['::ffff:172.16.0.1', 'mapped RFC 1918'],
    ['::ffff:169.254.169.254', 'mapped link-local'], ['::ffff:100.64.0.1', 'mapped shared address space'], ['::ffff:0.0.0.0', 'mapped unspecified'],
    ['::ffff:255.255.255.255', 'mapped broadcast'], ['::ffff:224.0.0.1', 'mapped multicast'], ['::ffff:198.18.0.1', 'mapped benchmark'],
    ['::ffff:192.0.2.1', 'mapped documentation'], ['64:ff9b::7f00:1', 'NAT64 of loopback'], ['2002:7f00:1::', '6to4 of loopback'],
    // Anything that is not an address as the standard writes one fails closed.
    ['', 'empty'], ['example.com', 'a name'], ['localhost', 'a name'], ['127.1', 'a short form of loopback'], ['0x7f.0.0.1', 'hexadecimal loopback'],
    ['2130706433', 'one integer, loopback'], ['134744072', 'one integer, 8.8.8.8 spelled as a name Node would look up'], ['0177.0.0.1', 'octal loopback'],
    ['[::1]', 'brackets'], ['fe80::1%eth0', 'a zone'], [' 8.8.8.8', 'a space before'], ['8.8.8.8 ', 'a space after'], ['8.8.8.08', 'a leading zero']
  ]

  it.each(REFUSED)('refuses %s (%s)', (address) => {
    expect(isPublicAddress(address)).toBe(false)
  })

  it.each([
    ['1.0.0.1'], ['8.8.8.8'], ['9.255.255.255'], ['11.0.0.0'], ['100.63.255.255'], ['100.128.0.0'], ['126.255.255.255'], ['128.0.0.0'],
    ['169.253.255.255'], ['169.255.0.0'], ['172.15.255.255'], ['172.32.0.0'], ['192.0.1.1'], ['192.0.3.0'], ['192.88.98.255'], ['192.88.100.0'],
    ['192.167.255.255'], ['192.169.0.0'], ['198.17.255.255'], ['198.20.0.0'], ['198.51.99.255'], ['198.51.101.0'], ['203.0.112.255'], ['203.0.114.0'],
    ['223.255.255.255'], ['93.184.216.34'],
    ['2001:4860:4860::8888'], ['2606:4700:4700::1111'], ['2a00:1450:4001:81::200e'], ['2001:db7:ffff::1'], ['2001:db9::1'], ['2001:1::1'], ['2001:3::1'],
    ['2620:fe::fe'], ['3ffe::1'], ['::ffff:8.8.8.8'], ['::FFFF:8.8.8.8'], ['::ffff:808:808'], ['64:ff9b::808:808'], ['2002:808:808::']
  ])('accepts %s', (address) => {
    expect(isPublicAddress(address)).toBe(true)
  })
})

describe('addressRecordsOf', () => {
  const ipv4 = (value: string): { type: string, value: string } => ({ type: 'ipv4', value })
  const ipv6 = (value: string): { type: string, value: string } => ({ type: 'ipv6', value })

  it('keeps the addresses of the records of both types, in the order they were answered, each in its one spelling', () => {
    expect(addressRecordsOf([ipv4('8.8.8.8'), ipv6('2001:DB8::1'), ipv4('1.1.1.1')])).toEqual([
      { type: 'ipv4', address: '8.8.8.8' }, { type: 'ipv6', address: '2001:db8::1' }, { type: 'ipv4', address: '1.1.1.1' }
    ])
  })

  it('leaves out the records of the content types, which are not its business', () => {
    expect(addressRecordsOf([{ type: 'ipfs', value: 'ipfs://bafy' }, ipv4('8.8.8.8'), { type: 'https', value: 'https://example.com' }])).toEqual([{ type: 'ipv4', address: '8.8.8.8' }])
  })

  it('drops a record whose value is not an address of its own type, without dropping the ones beside it', () => {
    const answered = [ipv4('01.2.3.4'), ipv4('::1'), ipv6('1.2.3.4'), ipv6('fe80::1%eth0'), ipv4('8.8.4.4'), ipv6('[2001:db8::2]'), ipv6('2001:db8::3')]
    expect(addressRecordsOf(answered)).toEqual([{ type: 'ipv4', address: '8.8.4.4' }, { type: 'ipv6', address: '2001:db8::3' }])
  })

  it('drops a record that is not an object with a type and a value of text, and takes nothing from a list that is not one', () => {
    expect(addressRecordsOf([null, 4, 'ipv4', [], {}, { type: 'ipv4' }, { value: '8.8.8.8' }, { type: 'ipv4', value: 8 }, { type: 4, value: '8.8.8.8' }, ipv4('8.8.8.8')])).toEqual([{ type: 'ipv4', address: '8.8.8.8' }])
    for (const answered of [undefined, null, 'ipv4', 8, {}]) expect(addressRecordsOf(answered as unknown as unknown[])).toEqual([])
  })

  it('does not take an inherited member for the type', () => {
    const inherited = Object.create({ type: 'ipv4', value: '8.8.8.8' }) as unknown
    expect(addressRecordsOf([inherited])).toEqual([])
  })

  it('holds an address once however many records say it, and in either spelling', () => {
    expect(addressRecordsOf([ipv4('8.8.8.8'), ipv4('8.8.8.8'), ipv6('2001:db8::1'), ipv6('2001:0DB8:0:0:0:0:0:1')])).toEqual([
      { type: 'ipv4', address: '8.8.8.8' }, { type: 'ipv6', address: '2001:db8::1' }
    ])
  })

  it('reads at most sixteen records, so a reply of thousands costs the same as one of sixteen', () => {
    expect(MAX_ADDRESS_RECORDS).toBe(16)
    const many = Array.from({ length: 5000 }, (_, i) => ipv4(`8.8.${Math.floor(i / 256)}.${i % 256}`))
    expect(addressRecordsOf(many)).toHaveLength(16)
    expect(addressRecordsOf(many)[15]).toEqual({ type: 'ipv4', address: '8.8.0.15' })
    // The seventeenth record is not read, whatever it is.
    expect(addressRecordsOf([...many.slice(0, 16).map(() => ({ type: 'ipfs', value: 'x' })), ipv4('8.8.8.8')])).toEqual([])
  })

  it('does not read the records after the sixteenth even when the first ones were refused', () => {
    expect(addressRecordsOf([...Array.from({ length: 16 }, () => ipv4('999.1.1.1')), ipv4('8.8.8.8')])).toEqual([])
  })
})
