import { describe, expect, it } from 'vitest'
import { capabilityRisk, isBroadRisk } from '../../../standards/risk-table.js'
import { grantKey, isBroadGrant } from '../broad-grants.js'

describe('isBroadGrant', () => {
  it.each([
    ['tcp.connect', ['*:*']],
    ['https.connect', ['*:*']],
    ['udp.send', ['*:*']],
    ['tcp.listen.local', ['8080']],
    ['tcp.listen.network', ['8080']],
    ['tcp.router', ['49152-65151']],
    ['udp.bind.local', ['8080']],
    ['udp.bind.network', ['8080']],
    ['web.context', ['https://a.example']],
    ['web.embed', ['https://a.example']]
  ] as const)('counts %s %j, whose wording carries a warning', (capability, patterns) => {
    expect(isBroadGrant(capability, patterns)).toBe(true)
  })

  it('counts a wide host set, which the wording warns about from half the most a manifest may name', () => {
    const hosts = Array.from({ length: 200 }, (_, index) => `host${String(index)}.example:443`)
    expect(isBroadGrant('tcp.connect', hosts)).toBe(true)
  })

  it.each([
    ['secrets', []],
    ['id', []],
    ['devices.hid', ['vendor=2c97']]
  ] as const)('counts %s, which is listed although its wording carries no warning', (capability, patterns) => {
    expect(isBroadGrant(capability, patterns)).toBe(true)
  })

  it.each([
    ['media.camera', []],
    ['media.microphone', []]
  ] as const)('counts %s, which a held grant opens with no question although the risk table keeps it below broad', (capability, patterns) => {
    expect(isBroadGrant(capability, patterns)).toBe(true)
    expect(isBroadRisk(capabilityRisk(capability, patterns))).toBe(false)
  })

  it.each([
    ['tcp.connect', ['example.com:443']],
    ['https.connect', ['example.com']],
    ['udp.send', ['example.com:3478']],
    ['fs', []],
    ['trust.score', []],
    ['fetch', []],
    ['integrations.list', []],
    ['install.id', []],
    ['media.screen', []]
  ] as const)('does not count the narrow grant %s %j', (capability, patterns) => {
    expect(isBroadGrant(capability, patterns)).toBe(false)
  })
})

describe('isBroadGrant reads the risk table', () => {
  it('is the table\'s broad risk, for every kind and a spread of patterns, and also the two media kinds a held grant opens unasked', () => {
    const openedUnasked = new Set<string>(['media.camera', 'media.microphone'])
    const kinds = ['tcp.connect', 'https.connect', 'udp.send', 'tcp.listen.local', 'tcp.listen.network', 'tcp.router', 'udp.bind.local', 'udp.bind.network', 'fs', 'id', 'web.context', 'web.embed', 'media.camera', 'media.microphone', 'media.screen', 'clipboard.read', 'secrets', 'trust.score', 'fetch', 'integrations.list', 'install.id', 'devices.hid'] as const
    for (const kind of kinds) {
      for (const patterns of [[], ['*:*'], ['example.com:443'], ['192.168.1.5:22'], ['8080'], ['vendor=2c97']]) {
        expect(isBroadGrant(kind, patterns), `${kind} ${JSON.stringify(patterns)}`).toBe(openedUnasked.has(kind) || isBroadRisk(capabilityRisk(kind, patterns)))
      }
    }
  })

  it('answers for a kind with no wording yet, which is not broad', () => {
    expect(isBroadGrant('clipboard.read', [])).toBe(false)
  })
})

describe('grantKey', () => {
  it('names the kind and the patterns', () => {
    expect(grantKey('https.connect', ['b.example', 'a.example'])).toBe('https.connect:["a.example","b.example"]')
    expect(grantKey('secrets', [])).toBe('secrets:[]')
  })

  it('is the same whatever order the patterns come in, and however often one is repeated', () => {
    expect(grantKey('tcp.connect', ['a.example:443', 'b.example:443', 'c.example:443'])).toBe(grantKey('tcp.connect', ['c.example:443', 'a.example:443', 'b.example:443']))
    expect(grantKey('tcp.connect', ['a.example:443'])).toBe(grantKey('tcp.connect', ['a.example:443', 'a.example:443']))
  })

  it('differs for another kind or another set of patterns', () => {
    expect(grantKey('tcp.connect', ['*:*'])).not.toBe(grantKey('udp.send', ['*:*']))
    expect(grantKey('https.connect', ['a.example'])).not.toBe(grantKey('https.connect', ['a.example', 'b.example']))
  })

  it('cannot read two patterns as one, even when a pattern holds a comma', () => {
    expect(grantKey('devices.hid', ['vendor=2c97,product=4011'])).not.toBe(grantKey('devices.hid', ['vendor=2c97', 'product=4011']))
  })

  it('stays short for a set of patterns as long as a manifest may declare, and stays the same for it', () => {
    const hosts = Array.from({ length: 256 }, (_, index) => `host-number-${String(index)}.example.org:443`)
    const key = grantKey('tcp.connect', hosts)
    expect(key.length).toBeLessThanOrEqual(256)
    expect(key.startsWith('tcp.connect:')).toBe(true)
    expect(grantKey('tcp.connect', [...hosts].reverse())).toBe(key)
    expect(grantKey('tcp.connect', hosts.slice(1))).not.toBe(key)
    expect(grantKey('udp.send', hosts)).not.toBe(key)
  })
})
