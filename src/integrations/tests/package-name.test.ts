import { describe, expect, it } from 'vitest'
import { PACKAGE_LIMITS } from '../../contracts/index.js'
import {
  RESERVED_PACKAGE_PREFIX, holdsName, isPackageName, isReservedPackageName, isVerifiedName, packageNameOf, reversedHost
} from '../package-name.js'

describe('isPackageName', () => {
  it.each([
    'com.example.prices', 'org.uniswap.app', 'eth.vitalik', 'a.b', 'com.example.a-b.c9', '8443.com.example', 'orivon.ipfs',
    'a.b.c.d.e.f.g.h'
  ])('accepts %s', (name) => {
    expect(isPackageName(name)).toBe(true)
  })

  it.each([
    ['one label', 'example'],
    ['nine labels', 'a.b.c.d.e.f.g.h.i'],
    ['an empty string', ''],
    ['an empty label', 'com..example'],
    ['a leading dot', '.com.example'],
    ['a trailing dot', 'com.example.'],
    ['upper case', 'com.Example.app'],
    ['a leading hyphen in a label', 'com.-example.app'],
    ['a trailing hyphen in a label', 'com.example-.app'],
    ['an underscore', 'com.my_app.prices'],
    ['a space', 'com.example .app'],
    ['a non-ASCII letter', 'com.exämple.app'],
    ['a slash', 'com.example/app'],
    ['a colon', 'com.example:8443'],
    ['a new line', 'com.example.app\n']
  ])('refuses %s', (_why, name) => {
    expect(isPackageName(name)).toBe(false)
  })

  it('holds a name to the length the contract states', () => {
    const label = 'a'.repeat(30)
    const longest = [label, label, label, 'a'.repeat(PACKAGE_LIMITS.nameLength - 90 - 3)].join('.')
    expect(longest).toHaveLength(PACKAGE_LIMITS.nameLength)
    expect(isPackageName(longest)).toBe(true)
    expect(isPackageName(`${longest}b`)).toBe(false)
  })
})

describe('the reserved prefix', () => {
  it('is orivon., and names a built-in only', () => {
    expect(RESERVED_PACKAGE_PREFIX).toBe('orivon.')
    expect(isReservedPackageName('orivon.ipfs')).toBe(true)
    expect(isReservedPackageName('orivon.wallet.accounts')).toBe(true)
    expect(isReservedPackageName('com.orivon.ipfs')).toBe(false)
    expect(isReservedPackageName('orivonx.ipfs')).toBe(false)
  })
})

describe('reversedHost', () => {
  it.each([
    ['https://app.uniswap.org', 'org.uniswap.app'],
    ['https://uniswap.org', 'org.uniswap'],
    ['https://vitalik.eth', 'eth.vitalik'],
    ['https://App.Uniswap.ORG', 'org.uniswap.app'],
    ['https://app.uniswap.org.', 'org.uniswap.app'],
    ['https://app.uniswap.org:443', 'org.uniswap.app'],
    ['http://app.uniswap.org:80', 'org.uniswap.app'],
    ['https://app.uniswap.org/path?x=1#y', 'org.uniswap.app'],
    ['https://xn--bcher-kva.example', 'example.xn--bcher-kva']
  ])('%s is %s', (origin, name) => {
    expect(reversedHost(origin)).toBe(name)
  })

  it('puts a port that is not the scheme default in front, so another port of the host is another name', () => {
    expect(reversedHost('https://example.com:8443')).toBe('8443.com.example')
    expect(reversedHost('http://example.com:8080')).toBe('8080.com.example')
    expect(reversedHost('https://example.com:80')).toBe('80.com.example')
    expect(reversedHost('https://example.com:8443')).not.toBe(reversedHost('https://example.com'))
  })

  it('names an address or a host with no dot by its port, the scheme default included', () => {
    expect(reversedHost('http://127.0.0.1:8080')).toBe('8080.1.0.0.127')
    expect(reversedHost('https://203.0.113.5')).toBe('443.5.113.0.203')
    expect(reversedHost('http://203.0.113.5')).toBe('80.5.113.0.203')
    expect(reversedHost('http://localhost:3000')).toBe('3000.localhost')
    expect(reversedHost('https://localhost')).toBe('443.localhost')
    expect(reversedHost('https://wiki')).toBe('443.wiki')
    expect(reversedHost('http://[::1]:3000')).toBe('3000.1')
    expect(reversedHost('https://[2001:db8::ff00:42:8329]')).toBe('443.42540766411282592856904265327123268393')
  })

  it('writes an IPv6 address as one decimal label of its value, from zero to the largest address', () => {
    expect(reversedHost('http://[::]:8080')).toBe('8080.0')
    expect(reversedHost('https://[::1]')).toBe('443.1')
    expect(reversedHost('http://[::ffff:7f00:1]')).toBe('80.281472812449793')
    expect(reversedHost('http://[ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]:8443')).toBe('8443.340282366920938463463374607431768211455')
    expect(reversedHost('https://[2001:db8:0:0:0:0:0:1]')).toBe(reversedHost('https://[2001:db8::1]'))
  })

  it('gives an IPv6 address a name no hostname, domain or IPv4 address spells', () => {
    const pairs: Array<[string, string]> = [
      ['https://[2001:db8::1]', 'https://20010db8000000000000000000000001'],
      ['http://[2001:db8::1]:8443', 'http://20010db8000000000000000000000001:8443'],
      ['https://[fe80::1]:8443', 'https://1.0.0.0.0.0.0.fe80:8443'],
      ['http://[::1]:3000', 'http://1:3000'],
      ['http://[::1]', 'http://00000000000000000000000000000001'],
      ['http://[ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]', 'http://340282366920938463463374607431768211455']
    ]
    for (const [address, other] of pairs) {
      const name = reversedHost(address)
      expect(name, address).toBeDefined()
      expect(reversedHost(other), `${address} and ${other}`).not.toBe(name)
    }
  })

  it('has a name for the host that fills the labels when no port goes in front', () => {
    expect(reversedHost('https://c.d.e.f.g.h.example.com')).toBe('com.example.h.g.f.e.d.c')
  })

  it('gives every port of one address a name of its own, and the two schemes\' own ports too', () => {
    const names = ['http://127.0.0.1:8080', 'http://127.0.0.1:8081', 'https://127.0.0.1', 'http://127.0.0.1'].map(reversedHost)
    expect(new Set(names).size).toBe(names.length)
  })

  it('gives two origins of one host and one port number the same name when only the scheme differs, so the holder of the name refuses the other', () => {
    const twins: Array<[string, string]> = [
      ['http://example.com:8443', 'https://example.com:8443'],
      ['http://127.0.0.1:44601', 'https://127.0.0.1:44601'],
      ['https://127.0.0.1', 'http://127.0.0.1:443'],
      ['http://127.0.0.1', 'https://127.0.0.1:80'],
      ['https://localhost', 'http://localhost:443'],
      ['http://example.com', 'https://example.com']
    ]
    for (const [first, second] of twins) {
      expect(reversedHost(first), first).toBe(reversedHost(second))
      expect(reversedHost(first), first).toBeDefined()
      expect(holdsName(first, second), `${first} then ${second}`).toBe(false)
    }
  })

  it('never spells a name that a website could reverse to, because a host does not end in a number', () => {
    for (const origin of ['http://127.0.0.1:8080', 'https://example.com:8443', 'https://localhost', 'http://[::1]:1']) {
      expect(reversedHost(origin)).toMatch(/^[0-9]+\./)
    }
    expect(reversedHost('https://example.com')).not.toMatch(/^[0-9]+\./)
  })

  it.each([
    ['text that is not a URL', 'not a url'],
    ['a scheme that has no origin', 'file:///home/me/index.html'],
    ['an empty host', 'https://'],
    ['a host with more labels than a name may hold', 'https://a.b.c.d.e.f.g.h.i.example.com'],
    ['a port in front of a host that already fills the labels', 'https://c.d.e.f.g.h.example.com:8443'],
    ['an underscore in a label', 'https://my_app.example.com'],
    ['a name under the reserved prefix', 'https://ipfs.orivon']
  ])('has no name for %s', (_why, origin) => {
    expect(reversedHost(origin)).toBeUndefined()
  })
})

describe('packageNameOf', () => {
  const origin = 'https://app.uniswap.org'

  it('is the manifest id when it is a name an origin may take', () => {
    expect(packageNameOf('org.uniswap.app.prices', origin)).toBe('org.uniswap.app.prices')
    expect(packageNameOf('com.somebody.else', origin)).toBe('com.somebody.else')
  })

  it('is the origin\'s reversed host when the id is not a package name', () => {
    expect(packageNameOf('My Price App', origin)).toBe('org.uniswap.app')
    expect(packageNameOf('prices', origin)).toBe('org.uniswap.app')
    expect(packageNameOf('Com.Example.App', origin)).toBe('org.uniswap.app')
    expect(packageNameOf('', origin)).toBe('org.uniswap.app')
    expect(packageNameOf(undefined, origin)).toBe('org.uniswap.app')
  })

  it('never lets an id take a name under the reserved prefix', () => {
    expect(packageNameOf('orivon.ipfs', origin)).toBe('org.uniswap.app')
    expect(packageNameOf('orivon.anything.at.all', origin)).toBe('org.uniswap.app')
  })

  it('lets an id take a name under the reserved prefix only for the one origin the build\'s list pairs it with', () => {
    const paired = (name: string, at: string): boolean => name === 'orivon.search' && at === 'https://search.orivon.eth'
    expect(packageNameOf('orivon.search', 'https://search.orivon.eth', paired)).toBe('orivon.search')
    expect(packageNameOf('orivon.search', 'https://search.orivon.eth/', paired)).toBe('orivon.search')
    expect(packageNameOf('orivon.search', 'https://evil.example', paired)).toBe('example.evil')
    expect(packageNameOf('orivon.search', 'https://search.orivon.eth:8443', paired)).toBe('8443.eth.orivon.search')
    expect(packageNameOf('orivon.nodes', 'https://search.orivon.eth', paired)).toBe('eth.orivon.search')
    expect(packageNameOf('orivon.search', 'not a url', paired)).toBeUndefined()
  })

  it('never lets an id take a name that only an address or a port derives', () => {
    expect(packageNameOf('8443.com.example', 'https://evil.example')).toBe('example.evil')
    expect(packageNameOf('1.0.0.127', 'https://evil.example')).toBe('example.evil')
    expect(packageNameOf('8443.com.example', 'https://example.com:8443')).toBe('8443.com.example')
  })

  it('is undefined when neither the id nor the origin gives a name', () => {
    expect(packageNameOf('prices', 'https://my_app.example.com')).toBeUndefined()
    expect(packageNameOf('com.example.prices', 'https://my_app.example.com')).toBe('com.example.prices')
  })
})

describe('isVerifiedName', () => {
  it('holds for the origin\'s reversed host and every name under it', () => {
    expect(isVerifiedName('org.uniswap.app', 'https://app.uniswap.org')).toBe(true)
    expect(isVerifiedName('org.uniswap.app.prices', 'https://app.uniswap.org')).toBe(true)
    expect(isVerifiedName('org.uniswap.app.prices.extra', 'https://app.uniswap.org')).toBe(true)
    expect(isVerifiedName('eth.vitalik.notes', 'https://vitalik.eth')).toBe(true)
  })

  it('holds for a name under a subdomain when the origin is the domain above it, which answers for every name below', () => {
    expect(isVerifiedName('org.uniswap.app.prices', 'https://uniswap.org')).toBe(true)
  })

  it('does not hold for another origin, a parent, a sibling or a name that merely begins alike', () => {
    expect(isVerifiedName('org.uniswap', 'https://app.uniswap.org')).toBe(false)
    expect(isVerifiedName('org.uniswap.other', 'https://app.uniswap.org')).toBe(false)
    expect(isVerifiedName('org.uniswap.appx', 'https://app.uniswap.org')).toBe(false)
    expect(isVerifiedName('org.uniswap.app', 'https://evil.example')).toBe(false)
  })

  it('does not hold for a name that is not a package name', () => {
    expect(isVerifiedName('org.uniswap.app.', 'https://app.uniswap.org')).toBe(false)
    expect(isVerifiedName('org.uniswap.App', 'https://app.uniswap.org')).toBe(false)
    expect(isVerifiedName('', 'https://app.uniswap.org')).toBe(false)
  })

  it('does not hold for an origin that is not https, which a network attacker can answer for', () => {
    expect(isVerifiedName('org.uniswap.app', 'http://app.uniswap.org')).toBe(false)
    expect(isVerifiedName('8080.1.0.0.127', 'http://127.0.0.1:8080')).toBe(false)
  })

  it('keeps a port of the host apart from the host', () => {
    expect(isVerifiedName('com.example', 'https://example.com:8443')).toBe(false)
    expect(isVerifiedName('8443.com.example.tools', 'https://example.com:8443')).toBe(true)
  })

  it('never holds for a name under the reserved prefix, unless the build\'s list pairs it with an https origin', () => {
    expect(isVerifiedName('orivon.ipfs', 'https://ipfs.orivon')).toBe(false)
    const paired = (name: string, at: string): boolean => name === 'orivon.search' && at.endsWith('search.orivon.eth')
    expect(isVerifiedName('orivon.search', 'https://search.orivon.eth', paired)).toBe(true)
    expect(isVerifiedName('orivon.search', 'https://search.orivon.eth')).toBe(false)
    expect(isVerifiedName('orivon.search', 'https://evil.example', paired)).toBe(false)
    expect(isVerifiedName('orivon.search', 'http://search.orivon.eth', paired)).toBe(false)
  })

  it('does not hold for an origin with no name', () => {
    expect(isVerifiedName('org.uniswap.app', 'not a url')).toBe(false)
  })
})

describe('holdsName', () => {
  it('lets any origin take a name nobody holds', () => {
    expect(holdsName(undefined, 'https://app.uniswap.org')).toBe(true)
  })

  it('lets the holder install and update again', () => {
    expect(holdsName('https://app.uniswap.org', 'https://app.uniswap.org')).toBe(true)
  })

  it('compares origins the way an origin is keyed: letter case, a default port and a trailing root dot make no other origin', () => {
    expect(holdsName('https://app.uniswap.org', 'https://APP.uniswap.org:443')).toBe(true)
    expect(holdsName('https://app.uniswap.org.', 'https://app.uniswap.org')).toBe(true)
  })

  it('refuses every other origin, a port or a scheme of the holder\'s host included', () => {
    expect(holdsName('https://app.uniswap.org', 'https://evil.example')).toBe(false)
    expect(holdsName('https://app.uniswap.org', 'https://uniswap.org')).toBe(false)
    expect(holdsName('https://app.uniswap.org', 'https://app.uniswap.org:8443')).toBe(false)
    expect(holdsName('https://app.uniswap.org', 'http://app.uniswap.org')).toBe(false)
  })

  it('fails closed when either origin cannot be read', () => {
    expect(holdsName('https://app.uniswap.org', 'not a url')).toBe(false)
    expect(holdsName('not a url', 'https://app.uniswap.org')).toBe(false)
    expect(holdsName(undefined, 'not a url')).toBe(false)
    expect(holdsName('not a url', 'not a url')).toBe(false)
  })
})
