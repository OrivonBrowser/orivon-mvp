import { describe, expect, it } from 'vitest'
import type { CapabilityKind, Pattern } from '../../../contracts/index.js'
import { MAX_PATTERNS } from '../../../broker/policy/connect-preflight.js'
import { capabilityRisk, isBroadRisk } from '../../../standards/risk-table.js'
import { describeCapabilityGrant } from '../grant-prompt-capability.js'
import { riskLevelOf } from '../risk-scale.js'

// The risk table decides which grants are broad; the wording decides which rows carry the alarm marker. They are two
// readings of the same grant and must never disagree: a row that warns is a high risk, and a grant the table calls broad
// warns, apart from the three kinds whose wording stays plain although they reach what a person keeps, is or uses.

const hosts = (count: number): Pattern[] => Array.from({ length: count }, (_, index) => `host${String(index)}.example:443`)
const CONNECT: CapabilityKind[] = ['tcp.connect', 'https.connect', 'udp.send']
const PLAIN_BUT_BROAD: ReadonlySet<CapabilityKind> = new Set(['secrets', 'id', 'devices.hid'])

const CONNECT_PATTERNS: Pattern[][] = [
  [], ['example.com:443'], ['example.com:1024-2048'], ['a.example:443', 'b.example:80'], hosts(32), hosts(MAX_PATTERNS / 2 - 1), hosts(MAX_PATTERNS / 2),
  ['*:*'], ['*:443'], ['example.com:443', '*:80'], ['*:*', '192.168.1.5:22'], ['192.168.1.5:22'], ['127.0.0.1:8080', 'a.example:443'], ['[::1]:8080'], ['169.254.169.254:80'], ['localhost:8080'], ['localhost:*'], ['LOCALHOST:5432', 'a.example:443'], ['localhost.example.com:443'], ['app.localhost:443'],
  ['8.8.8.8:53'], ['*:6697'], ['*:25', '*:443']
]
const OTHER_PATTERNS: Pattern[][] = [[], ['8080'], ['8080', '9090'], ['https://example.com'], ['*'], ['http://*.localhost:8123'], ['vendor=2c97'], ['https://a.example', 'https://b.example']]

describe('the risk table and the wording of a grant', () => {
  const grants: Array<[CapabilityKind, Pattern[]]> = [
    ...CONNECT.flatMap((kind) => CONNECT_PATTERNS.map((patterns): [CapabilityKind, Pattern[]] => [kind, patterns])),
    ...(['tcp.listen.local', 'tcp.listen.network', 'tcp.router', 'udp.bind.local', 'udp.bind.network', 'fs', 'id', 'web.context', 'web.embed', 'media.camera', 'media.microphone', 'media.screen', 'secrets', 'trust.score', 'fetch', 'integrations.list', 'install.id', 'devices.hid'] as const)
      .flatMap((kind) => OTHER_PATTERNS.map((patterns): [CapabilityKind, Pattern[]] => [kind, patterns]))
  ]

  it('calls a grant broad exactly when its wording warns, or its kind is one of the plain-worded broad ones', () => {
    for (const [kind, patterns] of grants) {
      const wording = PLAIN_BUT_BROAD.has(kind) || describeCapabilityGrant(kind, patterns).warning
      expect(isBroadRisk(capabilityRisk(kind, patterns)), `${kind} ${JSON.stringify(patterns).slice(0, 80)}`).toBe(wording)
    }
  })

  it('reads a program that runs as the person as severe, which nothing softens, and its row warns', () => {
    expect(riskLevelOf(capabilityRisk('bare.worker', []))).toBe('severe')
    expect(describeCapabilityGrant('bare.worker', []).warning).toBe(true)
  })

  it('reads every row that warns as a high risk, so softening it has a level to lower', () => {
    for (const [kind, patterns] of grants) {
      if (!describeCapabilityGrant(kind, patterns).warning) continue
      expect(riskLevelOf(capabilityRisk(kind, patterns)), `${kind} ${JSON.stringify(patterns).slice(0, 80)}`).toBe('high')
    }
  })
})
