import { describe, expect, it } from 'vitest'
import type { Manifest } from '../../../contracts/index.js'
import { MAX_ASKED_CONNECT_PATTERNS, addedConnectPatterns, askedConnectPattern, isAskedConnectPattern, mayAskConnect, restoredConnectPatterns } from '../ask-connect.js'
import { checkConnect } from '../connect.js'
import { decideGrantRequest } from '../request-grant.js'

// What an integration that declares `askConnect` may be asked at use: one exact host and port, only where nothing it holds covers the
// connection, and never more than the connection named.

const DECLARED = ['*:*', 'localhost:1633']

function manifestOf (tcp: { connect?: readonly string[], askConnect?: true }): Manifest {
  return { orivonApiVersion: 0, id: 'fixture', name: 'Fixture', version: '1.0.0', entry: '', capabilities: { net: { tcp } } }
}

const askable = manifestOf({ connect: DECLARED, askConnect: true })

describe('mayAskConnect', () => {
  it('holds only for askConnect over a non-empty connect', () => {
    expect(mayAskConnect(askable)).toBe(true)
    expect(mayAskConnect(manifestOf({ connect: DECLARED }))).toBe(false)
    expect(mayAskConnect(manifestOf({ connect: [], askConnect: true }))).toBe(false)
    expect(mayAskConnect(manifestOf({ askConnect: true }))).toBe(false)
    expect(mayAskConnect({ ...askable, capabilities: {} })).toBe(false)
  })
})

describe('isAskedConnectPattern', () => {
  it('accepts one exact host and one exact port', () => {
    for (const pattern of ['192.168.1.5:1633', 'localhost:1700', '127.0.0.1:9000', '[::1]:9000', 'node.example.com:8443']) expect(isAskedConnectPattern(pattern), pattern).toBe(true)
  })

  it('refuses a wildcard host, a port range, a wildcard port, a reserved port and anything a manifest could not declare', () => {
    for (const pattern of ['*:1633', '*:*', '192.168.1.5:1-65535', '192.168.1.5:*', '192.168.1.5:1633-1640', '192.168.1.5:25', 'node.example.com:53', '*.example.com:443', '2130706433:1633', '192.168.1.5', '', ' 192.168.1.5:1633']) expect(isAskedConnectPattern(pattern), pattern).toBe(false)
  })
})

describe('askedConnectPattern', () => {
  it('names the exact address a held wildcard does not reach: a home-network or loopback literal', () => {
    expect(askedConnectPattern(DECLARED, '192.168.1.5', 1633)).toBe('192.168.1.5:1633')
    expect(askedConnectPattern(DECLARED, '127.0.0.1', 1700)).toBe('127.0.0.1:1700')
    expect(askedConnectPattern(DECLARED, 'localhost', 1700)).toBe('localhost:1700')
    expect(askedConnectPattern(DECLARED, '[::1]', 1700)).toBe('[::1]:1700')
    expect(askedConnectPattern(DECLARED, '::1', 1700)).toBe('[::1]:1700')
  })

  it('asks nothing for what a held pattern already authorises, leaving the decision to the connect', () => {
    expect(askedConnectPattern(DECLARED, '8.8.8.8', 4001)).toBeNull()
    expect(askedConnectPattern(DECLARED, 'localhost', 1633)).toBeNull()
    expect(askedConnectPattern(DECLARED, '127.0.0.1', 1633)).toBeNull()
    expect(askedConnectPattern([...DECLARED, '192.168.1.5:1633'], '192.168.1.5', 1633)).toBeNull()
  })

  it('names a host as the page spelled it, normalised as a connect normalises it', () => {
    expect(askedConnectPattern(DECLARED, 'LocalHost.', 1700)).toBe('localhost:1700')
    expect(askedConnectPattern(['api.example.com:443'], 'API.Example.com', 8443)).toBe('api.example.com:8443')
  })

  it('asks for a name only when no held pattern could name it: a wildcard already covers every public name', () => {
    expect(askedConnectPattern(['api.example.com:443'], 'other.example.com', 443)).toBe('other.example.com:443')
    expect(askedConnectPattern(['api.example.com:443'], 'api.example.com', 443)).toBeNull()
    expect(askedConnectPattern(DECLARED, 'nas.example.com', 1633)).toBeNull()
  })

  it('never asks for a reserved port, a malformed request or an address no literal authorises', () => {
    expect(askedConnectPattern(DECLARED, '192.168.1.5', 25)).toBeNull()
    expect(askedConnectPattern(DECLARED, '192.168.1.5', 53)).toBeNull()
    expect(askedConnectPattern(DECLARED, '192.168.1.5', 0)).toBeNull()
    expect(askedConnectPattern(DECLARED, '192.168.1.5', 70000)).toBeNull()
    expect(askedConnectPattern(DECLARED, '192.168.1.5', 1.5)).toBeNull()
    expect(askedConnectPattern(DECLARED, '0177.0.0.1', 1633)).toBeNull()
    expect(askedConnectPattern(DECLARED, '2130706433', 1633)).toBeNull()
    expect(askedConnectPattern(DECLARED, 'fe80::1%eth0', 1633)).toBeNull()
    expect(askedConnectPattern(DECLARED, '224.0.0.251', 5353)).toBeNull()
    expect(askedConnectPattern(DECLARED, '255.255.255.255', 1633)).toBeNull()
    expect(askedConnectPattern(DECLARED, '', 1633)).toBeNull()
    expect(askedConnectPattern([], '192.168.1.5', 1633)).toBeNull()
  })

  it('names a pattern that, once held, lets the connect through to that address and no other', async () => {
    const asked = askedConnectPattern(DECLARED, '192.168.1.5', 1633)
    expect(asked).toBe('192.168.1.5:1633')
    const noNames = async (): Promise<readonly string[]> => { throw new Error('a literal is never resolved') }
    const held = [...DECLARED, asked as string]
    expect((await checkConnect(held, '192.168.1.5', 1633, noNames)).allowed).toBe(true)
    expect((await checkConnect(held, '192.168.1.5', 1634, noNames)).allowed).toBe(false)
    expect((await checkConnect(held, '192.168.1.6', 1633, noNames)).allowed).toBe(false)
    expect((await checkConnect(DECLARED, '192.168.1.5', 1633, noNames)).allowed).toBe(false)
  })
})

describe('addedConnectPatterns', () => {
  it('lists what the declaration does not cover, in the held order', () => {
    expect(addedConnectPatterns(DECLARED, [...DECLARED, '192.168.1.5:1633', '127.0.0.1:1700'])).toEqual(['192.168.1.5:1633', '127.0.0.1:1700'])
    expect(addedConnectPatterns(DECLARED, DECLARED)).toEqual([])
    expect(addedConnectPatterns(['192.168.1.5:1633'], ['192.168.1.5:1633'])).toEqual([])
  })
})

describe('restoredConnectPatterns', () => {
  it('keeps what the declaration covers and the addresses added at use', () => {
    const persisted = ['*:*', 'localhost:1633', '192.168.1.5:1633']
    expect(restoredConnectPatterns(askable, persisted)).toEqual(persisted)
  })

  it('drops a pattern of any other shape that the declaration no longer names, so a narrowed declaration stays narrow', () => {
    const narrowed = manifestOf({ connect: ['localhost:1633'], askConnect: true })
    expect(restoredConnectPatterns(narrowed, ['*:*', 'localhost:1633', '192.168.1.5:1633'])).toEqual(['localhost:1633', '192.168.1.5:1633'])
    expect(restoredConnectPatterns(narrowed, ['*:6697', '192.168.1.0:1-65535'])).toEqual([])
  })

  it('restores nothing for a manifest that does not ask at use', () => {
    expect(restoredConnectPatterns(manifestOf({ connect: DECLARED }), [...DECLARED, '192.168.1.5:1633'])).toEqual([])
  })

  it('restores nothing when more addresses were added than one integration may hold', () => {
    const many = Array.from({ length: MAX_ASKED_CONNECT_PATTERNS + 1 }, (_, index) => `192.168.1.${String(index + 1)}:1633`)
    expect(restoredConnectPatterns(askable, [...DECLARED, ...many])).toEqual([])
    expect(restoredConnectPatterns(askable, [...DECLARED, ...many.slice(0, MAX_ASKED_CONNECT_PATTERNS)])).toHaveLength(DECLARED.length + MAX_ASKED_CONNECT_PATTERNS)
  })

  it('ignores a value that is no string', () => {
    expect(restoredConnectPatterns(askable, [...DECLARED, 7 as unknown as string])).toEqual(DECLARED)
  })
})

describe('the question at use is not a request an app can make', () => {
  it('leaves decideGrantRequest strict: an address outside connect is refused even when askConnect is declared', () => {
    expect(decideGrantRequest(askable, 'tcp.connect', ['192.168.1.5:1633']).allowed).toBe(false)
    expect(decideGrantRequest(askable, 'tcp.connect', undefined)).toEqual({ allowed: true, patterns: DECLARED })
  })
})
