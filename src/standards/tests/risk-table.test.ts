import { describe, expect, it } from 'vitest'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { MAX_PATTERNS } from '../../broker/policy/connect-preflight.js'
import { effectiveRisk, SECTIONS } from '../floors.js'
import { BROAD_RISK, capabilityRisk, codeGroupRisk, isBroadRisk } from '../risk-table.js'

/** Every kind: a kind added to the contract without a row here fails to compile. */
const KINDS: Record<CapabilityKind, true> = {
  'tcp.connect': true,
  'tcp.listen.local': true,
  'tcp.listen.network': true,
  'udp.bind.local': true,
  'udp.bind.network': true,
  'udp.send': true,
  'https.connect': true,
  fs: true,
  id: true,
  'web.context': true,
  'web.embed': true,
  'media.camera': true,
  'media.microphone': true,
  'media.screen': true,
  'clipboard.read': true,
  secrets: true,
  'trust.score': true,
  'devices.hid': true
}
const ALL_KINDS = Object.keys(KINDS) as CapabilityKind[]
const CONNECT_KINDS: CapabilityKind[] = ['tcp.connect', 'https.connect', 'udp.send']
const hosts = (count: number): Pattern[] => Array.from({ length: count }, (_, index) => `host${String(index)}.example:443`)

describe('capabilityRisk', () => {
  it('answers a whole number from 0 to 10 for every kind, with and without patterns', () => {
    for (const kind of ALL_KINDS) {
      for (const patterns of [[], ['*'], ['*:*'], ['example.com:443'], ['8080']]) {
        const risk = capabilityRisk(kind, patterns)
        expect(Number.isInteger(risk), `${kind} ${JSON.stringify(patterns)}`).toBe(true)
        expect(risk).toBeGreaterThanOrEqual(0)
        expect(risk).toBeLessThanOrEqual(10)
      }
    }
  })

  it('puts the kinds that reach what a person keeps, is or runs at the broad risk whatever they name', () => {
    for (const kind of ['secrets', 'id', 'devices.hid', 'web.context', 'web.embed', 'tcp.listen.local', 'tcp.listen.network', 'udp.bind.local', 'udp.bind.network'] as const) {
      expect(capabilityRisk(kind, []), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['8080']), kind).toBe(BROAD_RISK)
    }
    expect(BROAD_RISK).toBe(8)
  })

  it('keeps the kinds that ask again for each use, or reach only their own folder, below the broad risk', () => {
    for (const kind of ['fs', 'trust.score', 'media.camera', 'media.microphone', 'media.screen', 'clipboard.read'] as const) {
      expect(capabilityRisk(kind, []), kind).toBeLessThan(BROAD_RISK)
    }
  })

  it('raises a connect grant with the breadth of what it names', () => {
    for (const kind of CONNECT_KINDS) {
      const one = capabilityRisk(kind, ['example.com:443'])
      const portRange = capabilityRisk(kind, ['example.com:1024-2048'])
      const several = capabilityRisk(kind, ['a.example:443', 'b.example:443'])
      const many = capabilityRisk(kind, hosts(32))
      expect(one, kind).toBeLessThan(portRange)
      expect(one, kind).toBeLessThan(several)
      expect(several, kind).toBeLessThanOrEqual(many)
      expect(many, kind).toBeLessThan(BROAD_RISK)
    }
  })

  it('makes a connect grant broad for any public address, for an address that is not public and for a host set too large to weigh', () => {
    for (const kind of CONNECT_KINDS) {
      expect(capabilityRisk(kind, ['*:*']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['*:443']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['example.com:443', '*:80']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['192.168.1.5:22']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['127.0.0.1:8080']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['[::1]:8080']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, hosts(MAX_PATTERNS / 2)), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, hosts(MAX_PATTERNS / 2 - 1)), kind).toBeLessThan(BROAD_RISK)
    }
  })

  it('does not count a public address literal, or a name that is not an address, as reaching beyond the internet', () => {
    for (const kind of CONNECT_KINDS) {
      expect(capabilityRisk(kind, ['8.8.8.8:53']), kind).toBeLessThan(BROAD_RISK)
      expect(capabilityRisk(kind, ['localhost.example.com:443']), kind).toBeLessThan(BROAD_RISK)
    }
  })

  it('grants nothing for a pattern the grammar cannot read', () => {
    for (const kind of CONNECT_KINDS) {
      expect(capabilityRisk(kind, ['not a pattern']), kind).toBe(0)
      expect(capabilityRisk(kind, []), kind).toBe(0)
    }
  })

  it('counts a host once however many ports it names', () => {
    const ports = Array.from({ length: 200 }, (_, index) => `example.com:${String(1024 + index)}`)
    for (const kind of CONNECT_KINDS) expect(capabilityRisk(kind, ports), kind).toBeLessThan(BROAD_RISK)
  })
})

describe('isBroadRisk', () => {
  it('is true from the broad risk up', () => {
    expect(isBroadRisk(BROAD_RISK - 1)).toBe(false)
    expect(isBroadRisk(BROAD_RISK)).toBe(true)
    expect(isBroadRisk(10)).toBe(true)
  })
})

describe('codeGroupRisk', () => {
  it('is the risk a group is shown and asked at: its floor-raised risk', () => {
    for (const section of SECTIONS) {
      for (const risk of [0, 3, 7, 10]) expect(codeGroupRisk(risk, section)).toBe(effectiveRisk(risk, section))
    }
    expect(codeGroupRisk(0, 'account')).toBe(8)
    expect(isBroadRisk(codeGroupRisk(0, 'account'))).toBe(true)
    expect(codeGroupRisk(0, 'integration-list')).toBe(10)
  })
})
