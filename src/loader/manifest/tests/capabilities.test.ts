// `capabilities.net.concurrentSockets` validation (open-questions.md A80).
// ./manifest.test.ts is at the Rule 2 test-file limit, so this file takes the
// new field rather than growing it past 800 lines.

import { describe, expect, it } from 'vitest'
import { parseManifest } from '../manifest.js'
import type { NetCapability } from '../../../contracts/index.js'

function manifestWith (net: unknown): unknown {
  return {
    orivonApiVersion: 0,
    id: 'app.test',
    name: 'Test',
    version: '1.0.0',
    entry: 'index.html',
    capabilities: { net }
  }
}

function parsed (net: unknown): NetCapability {
  const result = parseManifest(JSON.stringify(manifestWith(net)))
  if (!result.ok) throw new Error(`expected the manifest to parse, and it was rejected: ${result.reason}`)
  return result.manifest.capabilities.net ?? {}
}

function rejection (net: unknown): string {
  const result = parseManifest(JSON.stringify(manifestWith(net)))
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

describe('capabilities.net.concurrentSockets', () => {
  it('is accepted as a positive integer', () => {
    expect(parsed({ concurrentSockets: 200 }).concurrentSockets).toBe(200)
  })

  it('is optional -- omitting it is not an error', () => {
    expect(parsed({}).concurrentSockets).toBeUndefined()
  })

  it('sits alongside tcp and udp rather than replacing them', () => {
    const outcome = parseManifest(JSON.stringify(manifestWith({ concurrentSockets: 12, tcp: { connect: ['*:*'] } })))
    if (!outcome.ok) throw new Error(outcome.reason)
    expect(outcome.manifest.capabilities.net?.concurrentSockets).toBe(12)
    expect(outcome.manifest.capabilities.net?.tcp?.connect).toEqual(['*:*'])
  })

  it('rejects a non-number', () => {
    expect(rejection({ concurrentSockets: '200' })).toContain('concurrentSockets')
  })

  it('rejects a fraction', () => {
    expect(rejection({ concurrentSockets: 1.5 })).toContain('integer')
  })

  it('rejects zero and negatives -- absence is how you say "none"', () => {
    expect(rejection({ concurrentSockets: 0 })).toContain('positive')
    expect(rejection({ concurrentSockets: -5 })).toContain('positive')
  })

  it('rejects Infinity and NaN', () => {
    expect(rejection({ concurrentSockets: Number.POSITIVE_INFINITY })).toContain('finite')
    expect(rejection({ concurrentSockets: Number.NaN })).toContain('finite')
  })

  it('ACCEPTS a number above the platform ceiling -- the broker clamps it', () => {
    // Deliberate, and the reason is in contracts/manifest.ts: rejecting here
    // would turn a later change to LIMITS.concurrentSockets into a breaking
    // change for every manifest that had declared the old ceiling.
    expect(parsed({ concurrentSockets: 100_000 }).concurrentSockets).toBe(100_000)
  })

  it('still rejects an unrecognised sibling field, so the new key did not widen the object', () => {
    expect(rejection({ concurrentSockets: 12, wat: 1 })).toContain('unrecognised')
  })
})

// capabilities.net.https -- contracts/manifest.ts's HttpsCapability has
// always declared this field (`https.connect`, ADR-0017's separate,
// hostname-matched grant); this loader-side reader never implemented it.
// Found while building A158's hydration tests, which need a REAL pinned
// manifest that actually declares https.connect for GrantLedger's
// re-validation to have anything to check against -- every existing test
// exercising https.connect (serve.test.ts, electron/tests/serve.test.ts) injected
// the grant as a raw callback, never through a real declared-and-parsed
// manifest, so this gap had no test that could have caught it. Filed as
// A164 (docs/open-questions.md): independent of A158's own mechanism, but
// blocking, since without it no real app could ever install (fetch/bundle.ts
// calls this SAME parseManifest) with https.connect in its manifest at all.
describe('capabilities.net.https.connect (A164)', () => {
  it('is accepted, same host:port syntax as tcp.connect', () => {
    expect(parsed({ https: { connect: ['api.example.com:443'] } }).https?.connect).toEqual(['api.example.com:443'])
  })

  it('accepts "*:*", the same unlimited-HTTPS declaration tcp.connect allows (ADR-0017)', () => {
    expect(parsed({ https: { connect: ['*:*'] } }).https?.connect).toEqual(['*:*'])
  })

  it('is optional -- omitting it is not an error', () => {
    expect(parsed({}).https).toBeUndefined()
  })

  it('sits alongside tcp, udp and concurrentSockets rather than replacing them', () => {
    const outcome = parseManifest(JSON.stringify(manifestWith({
      tcp: { connect: ['*:*'] }, https: { connect: ['cdn.example.com:443'] }, concurrentSockets: 12
    })))
    if (!outcome.ok) throw new Error(outcome.reason)
    expect(outcome.manifest.capabilities.net?.tcp?.connect).toEqual(['*:*'])
    expect(outcome.manifest.capabilities.net?.https?.connect).toEqual(['cdn.example.com:443'])
    expect(outcome.manifest.capabilities.net?.concurrentSockets).toBe(12)
  })

  it('rejects the same malformed host:port patterns tcp.connect already rejects -- one grammar, not two', () => {
    expect(rejection({ https: { connect: ['not a valid pattern'] } })).toContain('https.connect')
  })

  it('rejects an unrecognised sibling field inside https, so the new key did not widen the object', () => {
    expect(rejection({ https: { connect: ['api.example.com:443'], wat: 1 } })).toContain('unrecognised')
  })

  it('rejects a non-object https value', () => {
    expect(rejection({ https: 'nope' })).toContain('https')
  })
})

// tcp.connect and https.connect take a wildcard host paired with a port or a
// port range; udp.send takes it only as "*:*" (A304).
describe('a wildcard host paired with a port', () => {
  it('is accepted for tcp.connect and https.connect', () => {
    expect(parsed({ tcp: { connect: ['*:6697'] } }).tcp?.connect).toEqual(['*:6697'])
    expect(parsed({ https: { connect: ['*:6660-6699'] } }).https?.connect).toEqual(['*:6660-6699'])
  })

  it('is rejected for udp.send, which accepts the wildcard host only as "*:*"', () => {
    expect(parsed({ udp: { send: ['*:*'] } }).udp?.send).toEqual(['*:*'])
    expect(rejection({ udp: { send: ['*:53'] } })).toContain('udp.send')
    expect(rejection({ udp: { send: ['*:53'] } })).toContain('"*:*"')
  })

  it('rejects a bracketed wildcard for every kind, which every other reader would take for a literal host', () => {
    expect(rejection({ tcp: { connect: ['[*]:443'] } })).toContain('never bracketed')
    expect(rejection({ https: { connect: ['[*]:*'] } })).toContain('never bracketed')
    expect(rejection({ udp: { send: ['[*]:*'] } })).toContain('never bracketed')
  })

  it('still rejects a sub-glob host and a malformed port on the wildcard', () => {
    expect(rejection({ tcp: { connect: ['*.example.com:6697'] } })).toContain('sub-glob')
    expect(rejection({ tcp: { connect: ['*:99999'] } })).toContain('malformed port')
  })
})

describe('udp.sendLan -- the devices on the person\'s own network', () => {
  it('is a list of ports beside udp.send, kept as written', () => {
    expect(parsed({ udp: { send: ['*:*'], sendLan: ['*'] } }).udp).toEqual({ send: ['*:*'], sendLan: ['*'] })
    expect(parsed({ udp: { sendLan: ['5683', '49152-65535'] } }).udp).toEqual({ sendLan: ['5683', '49152-65535'] })
  })

  it('is rejected as an empty list, and names no host', () => {
    expect(rejection({ udp: { sendLan: [] } })).toContain('omit the field')
    for (const pattern of ['*:*', '192.168.1.5:5683', 'lan', '192.168.0.0/16', ' *', '']) {
      expect(rejection({ udp: { sendLan: [pattern] } }), pattern).toContain('it names no host')
    }
  })

  it('is rejected for a port the grant never reaches, saying what to write', () => {
    expect(rejection({ udp: { sendLan: ['53'] } })).toContain('ports below 1024')
    expect(rejection({ udp: { sendLan: ['1-65535'] } })).toContain('a range from 1024')
    expect(rejection({ udp: { sendLan: ['5351'] } })).toContain('udp.send')
  })

  it('has no counterpart for tcp or https', () => {
    expect(rejection({ tcp: { connectLan: ['*'] } })).toContain('unrecognised field')
    expect(rejection({ https: { connectLan: ['*'] } })).toContain('unrecognised field')
  })
})
