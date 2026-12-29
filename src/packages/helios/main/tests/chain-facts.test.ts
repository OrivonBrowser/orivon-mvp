import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { SECTION_LIMITS, clearReportSections, packageSections, plainSections } from '../../../../main/diagnostics/package-sections.js'
import { clearHostOffers, hostReportOf } from '../../../../main/integration-host/host-offer-hook.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { clockLead, nodeClockLead, tellClockLead } from '../../../../main/verifier/node-clock.js'
import { MAX_REPORT_KEYS } from '../../../../integrations/host-offer-wire.js'
import { HELIOS_DECLARATION_ID } from '../../integration/declaration.js'
import { MAX_PLACES, factsReport } from '../../integration/facts-report.js'
import type { ChainFacts } from '../../integration/facts-report.js'
import { SERVER_ROLES } from '../../integration/light-client/server-tally.js'
import type { ServerCounts, ServerRole } from '../../integration/light-client/server-tally.js'
import { HELIOS_PACKET } from '../index.js'
import { installReportSection } from '../report-section.js'

const ORIGIN = originOf(HELIOS_PACKET)
const principal = integrationPrincipal(ORIGIN, HELIOS_DECLARATION_ID) as string
const ETH = `${HELIOS_PACKET.name}-ethereum`

afterEach(() => {
  clearReportSections()
  clearHostOffers()
  tellClockLead('helios:ethereum', undefined)
  tellClockLead('helios:gnosis', undefined)
})

const server = (role: ServerRole, place: number, over: Partial<Record<'answered' | 'cut' | 'refused' | 'silent' | 'nameNotFound' | 'unreachable', number>> = {}): ServerCounts => ({ role, place, answered: 0, cut: 0, refused: 0, silent: 0, nameNotFound: 0, unreachable: 0, ...over })

const FACTS: ChainFacts = {
  chain: 'ethereum',
  run: 1,
  state: 'failed',
  failure: 'clock-behind',
  failedStarts: 2,
  source: 'release',
  ageHours: 25,
  secondsBehind: 31,
  own: { execution: false, consensus: false },
  servers: [server('execution', 2, { answered: 3, silent: 1 })]
}

function take (report: Readonly<Record<string, string | number | boolean>>): void {
  hostReportOf(principal)?.(report)
}
const install = (): void => { installReportSection(HELIOS_PACKET.name, ORIGIN) }
const section = (name = ETH): unknown => packageSections()[name]
const words = (): string => plainSections(packageSections()).map(({ title, lines }) => `${title}\n${lines.join('\n')}`).join('\n')

describe('a chain\'s facts in the bug report', () => {
  it('says how old the block names are read from is, while a backup beacon server is followed', () => {
    install()
    take(factsReport({ ...FACTS, state: 'synced', olderHeadMinutes: 7 }))
    expect(section()).toMatchObject({ lightClient: { state: 'synced', olderHeadMinutes: 7 } })
    expect(words()).toContain('Reading names from a block 7 minutes old, through a backup beacon server.')
    take(factsReport({ ...FACTS, state: 'synced' }))
    expect(words()).not.toContain('Reading names from')
  })

  it('states each thing as a number, a flag or a word, under the chain\'s own section once its page has told any', () => {
    install()
    expect(Object.keys(packageSections())).toEqual([HELIOS_PACKET.name])
    take(factsReport(FACTS))
    expect(section()).toEqual({
      lightClient: { state: 'failed', failure: 'clock-behind', failedStarts: 2 },
      checkpoint: { source: 'release', ageHours: 25 },
      clock: { secondsBehind: 31 },
      servers: { execution2: { answered: 3, silent: 1 } }
    })
    take(factsReport({ ...FACTS, chain: 'gnosis', state: 'synced', msToFirstSync: 900 }))
    expect(section(`${HELIOS_PACKET.name}-gnosis`)).toMatchObject({ lightClient: { state: 'synced', msToFirstSync: 900 } })
  })

  it('says it in sentences, under `.eth names` for Ethereum and `Gnosis Chain` for Gnosis', () => {
    install()
    take(factsReport(FACTS))
    take(factsReport({ ...FACTS, chain: 'gnosis' }))
    const said = plainSections(packageSections())
    expect(said.map((each) => each.title)).toEqual(['.eth names', 'Gnosis Chain'])
    expect(said[0]?.lines).toEqual([
      'Light client: failed; failed to start 2 times, last because: clock-behind; never synced in this run.',
      'Checkpoint: release, 25 hours old.',
      'Clock: 31 s behind the servers.',
      'Ethereum server 2: answered 3, stopped part way 0, refused 0, silent 1, name not found 0, unreachable 0.'
    ])
    expect(said[1]?.lines).toContain('Gnosis server 2: answered 3, stopped part way 0, refused 0, silent 1, name not found 0, unreachable 0.')
  })

  it('says of a server the person named only that it is in use', () => {
    install()
    take(factsReport({ ...FACTS, own: { execution: true, consensus: false }, servers: [] }))
    expect(section()).toMatchObject({ ownExecution: true, servers: {} })
    expect(words()).toContain('The person uses their own Ethereum servers; those are not counted.')
  })

  it('carries no address, name or path, whatever a report holds', () => {
    install()
    const secret = 'https://mine.secret-site.eth/home/ann/key-abc123'
    take({ ...factsReport(FACTS), factsFailure: secret, factsSource: secret, factsProblem: secret, factsFetch: secret, factsAgeHours: secret, factsSeconds: secret, factsSyncMs: secret, factsOlderHead: secret, factsExecution1: secret, factsConsensus1: '1,2,3,4,5,6', factsUrl: secret, factsLead: secret })
    expect(`${JSON.stringify(packageSections())}\n${words()}`).not.toMatch(/secret|mine|ann\b|abc123|https/)
    expect(section()).toMatchObject({ servers: { execution2: { answered: 3 } } })
    const before = JSON.stringify(packageSections())
    for (const bad of [{ factsChain: 'sepolia' }, { factsState: secret }, { factsRun: secret }, { factsFailed: -1 }]) take({ ...factsReport(FACTS), ...bad })
    expect(JSON.stringify(packageSections())).toBe(before)
  })

  it('adds the counts and failures of a page that is gone to those of the page that runs, and replaces a snapshot of the same page', () => {
    install()
    take(factsReport(FACTS))
    take(factsReport(FACTS))
    take(factsReport({ ...FACTS, run: 2, state: 'synced', failedStarts: 1, failure: 'sync-timeout', servers: [server('execution', 2, { answered: 4 })] }))
    expect(section()).toMatchObject({ lightClient: { state: 'synced', failedStarts: 3, failure: 'sync-timeout' }, servers: { execution2: { answered: 7, silent: 1 } } })
  })

  it('stays within a section\'s limits and a report\'s keys with every server of every role having failed every way', () => {
    install()
    const servers = SERVER_ROLES.flatMap((role) => Array.from({ length: MAX_PLACES[role] }, (_, at) => server(role, at + 1, { answered: 1_000_000, cut: 1, refused: 1, silent: 1, nameNotFound: 1, unreachable: 1 })))
    const report = factsReport({ ...FACTS, msToFirstSync: 1, olderHeadMinutes: 9, problem: 'too-old', fetchProblem: 'disagree', own: { execution: true, consensus: true }, lead: { ms: 5, broad: true }, servers })
    expect(Object.keys(report).length).toBeLessThanOrEqual(MAX_REPORT_KEYS)
    take(report)
    expect(section()).toMatchObject({ serversLeftOut: expect.any(Number) as number })
    expect(Buffer.byteLength(JSON.stringify(section()))).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
  })

  it('tells the browser how far the clock is off as the page says it, and takes it back', () => {
    install()
    take(factsReport(FACTS))
    expect(clockLead()).toBe(0)
    take(factsReport({ ...FACTS, lead: { ms: 90_000, broad: false } }))
    expect([clockLead(), nodeClockLead()]).toEqual([90_000, 0])
    take(factsReport(FACTS))
    expect(clockLead()).toBe(90_000)
    take(factsReport({ ...FACTS, chain: 'gnosis', lead: { ms: -7_200_000, broad: true } }))
    expect([clockLead(), nodeClockLead()]).toEqual([-7_200_000, -7_200_000])
    take(factsReport({ ...FACTS, chain: 'gnosis', state: 'off', lead: null }))
    expect([clockLead(), nodeClockLead()]).toEqual([90_000, 0])
    take({ ...factsReport(FACTS), factsLead: Number.POSITIVE_INFINITY })
    expect(clockLead()).toBe(90_000)
  })
})
