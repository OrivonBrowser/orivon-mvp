import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { SECTION_LIMITS, clearReportSections, packageSections } from '../../../../main/diagnostics/package-sections.js'
import { clearHostOffers, hostReportOf } from '../../../../main/integration-host/host-offer-hook.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { HELIOS_DECLARATION_ID } from '../../integration/declaration.js'
import { logReadReport } from '../../integration/log-read-counts.js'
import { MAX_OWN_SERVERS, MAX_REPORTED_CALLS, SERVER_PROBLEMS, serversReport } from '../../integration/server-report.js'
import { HELIOS_PACKET } from '../index.js'
import { installReportSection, noteLogRead } from '../report-section.js'

const ORIGIN = originOf(HELIOS_PACKET)
const principal = integrationPrincipal(ORIGIN, HELIOS_DECLARATION_ID)
const NONE = { answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 }

afterEach(() => {
  clearReportSections()
  clearHostOffers()
})

const section = (): unknown => packageSections()[HELIOS_PACKET.name]

describe('the Helios package\'s section of the bug report', () => {
  it('is the counts of the reads of logs on both chains under the package\'s name, and takes the reports of the package\'s own page only', () => {
    expect(principal).not.toBeNull()
    expect(hostReportOf(principal as string)).toBeUndefined()
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    expect(Object.keys(packageSections())).toEqual(['helios'])
    expect(section()).toMatchObject({ logReads: { ethereum: expect.any(Object), gnosis: expect.any(Object) } })
    // Before any client has started in this run, the section says so for each chain: the choice is not known and no call was made.
    for (const chain of ['ethereum', 'gnosis']) expect((section() as Record<string, unknown>)[`${chain}Servers`], chain).toEqual({ choice: 'unknown', own: 0, beacon: 0, tried: 0, failed: 0, last: 'none' })
    expect(hostReportOf(principal as string)).toBeTypeOf('function')
    expect(hostReportOf(integrationPrincipal(ORIGIN, 'someone-else') as string)).toBeUndefined()
  })

  it('counts each read the page tells of, by chain and outcome, as the report reads them', () => {
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    const before = section() as { logReads: { ethereum: typeof NONE, gnosis: typeof NONE } }
    const take = hostReportOf(principal as string)
    take?.(logReadReport('gnosis', 'split'))
    take?.(logReadReport('gnosis', 'split'))
    take?.(logReadReport('ethereum', 'failed'))
    const after = section() as { logReads: { ethereum: typeof NONE, gnosis: typeof NONE } }
    expect(after.logReads.gnosis.split - before.logReads.gnosis.split).toBe(2)
    expect(after.logReads.ethereum.failed - before.logReads.ethereum.failed).toBe(1)
    expect(Object.keys(after.logReads.gnosis)).toEqual(['answered', 'split', 'tooWide', 'tooSlow', 'tooLarge', 'failed'])
  })

  it('counts nothing for a report that is not one of a read that ended, whatever else it says', () => {
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    const before = JSON.stringify(section())
    const take = hostReportOf(principal as string)
    for (const report of [{}, { logReadChain: 'sepolia', logReadOutcome: 'answered' }, { logReadChain: 'gnosis', logReadOutcome: 'a read of 0x00000000000000000000000000000000000000aa' }, { mapping: 'mapped', via: 'port' }]) take?.(report)
    expect(JSON.stringify(section())).toBe(before)
  })

  it('counts the reads of a test build\'s stand-in through the same counter, and states no address, topic or range', () => {
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    const before = section() as { logReads: { ethereum: typeof NONE } }
    noteLogRead('ethereum', 'answered')
    const after = section() as { logReads: { ethereum: typeof NONE } }
    expect(after.logReads.ethereum.answered - before.logReads.ethereum.answered).toBe(1)
    expect(JSON.stringify(after)).not.toMatch(/0x|topic|address|block/i)
  })
  it('states the shape of Gnosis Chain\'s servers: nothing known of the choice and no call before a start says, then the kind, how many are the person\'s, the calls, the failures and the last failure\'s word', () => {
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    const gnosis = (): unknown => (section() as { gnosisServers: unknown }).gnosisServers
    const before = gnosis() as { tried: number, failed: number }
    expect(Object.keys(gnosis() as object)).toEqual(['choice', 'own', 'beacon', 'tried', 'failed', 'last'])
    const take = hostReportOf(principal as string)
    take?.(serversReport('gnosis', { chosen: { kind: 'custom', own: 2, beacon: true }, tried: 4, failed: 1, last: 'rate-limited' }))
    take?.(serversReport('gnosis', { tried: 3, failed: 2, last: 'no-answer' }))
    expect(gnosis()).toEqual({ choice: 'custom', own: 2, beacon: 1, tried: before.tried + 7, failed: before.failed + 3, last: 'no-answer' })
  })

  it('states the shape of Ethereum\'s servers beside Gnosis Chain\'s, in the same words: unknown until a client has started, then the kind, how many are the person\'s, the calls, the failures and the last failure\'s word', () => {
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    const read = (): { ethereumServers: Record<string, unknown>, gnosisServers: Record<string, unknown> } => section() as { ethereumServers: Record<string, unknown>, gnosisServers: Record<string, unknown> }
    expect(Object.keys(section() as object)).toEqual(['logReads', 'ethereumServers', 'gnosisServers', 'carry'])
    const before = read()
    expect(Object.keys(before.ethereumServers)).toEqual(['choice', 'own', 'beacon', 'tried', 'failed', 'last'])
    const take = hostReportOf(principal as string)
    take?.(serversReport('ethereum', { chosen: { kind: 'custom', own: 3, beacon: true }, tried: 5, failed: 2, last: 'unreachable' }))
    take?.(serversReport('ethereum', { tried: 1, failed: 1, last: 'server-error' }))
    expect(read().ethereumServers).toEqual({ choice: 'custom', own: 3, beacon: 1, tried: (before.ethereumServers['tried'] as number) + 6, failed: (before.ethereumServers['failed'] as number) + 3, last: 'server-error' })
    expect(read().gnosisServers, 'Ethereum\'s servers add nothing to Gnosis Chain\'s').toEqual(before.gnosisServers)
  })

  it('keeps the counts of each chain\'s servers apart: a report of one changes nothing of the other', () => {
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    const read = (): { ethereumServers: unknown, gnosisServers: unknown } => section() as { ethereumServers: unknown, gnosisServers: unknown }
    const take = hostReportOf(principal as string)
    const [ethereum, gnosis] = [read().ethereumServers, read().gnosisServers]
    take?.(serversReport('gnosis', { chosen: { kind: 'custom', own: 1, beacon: false }, tried: 2, failed: 2, last: 'refused' }))
    expect(read().ethereumServers).toEqual(ethereum)
    const afterGnosis = read().gnosisServers
    expect(afterGnosis).not.toEqual(gnosis)
    take?.(serversReport('ethereum', { chosen: { kind: 'orivon', own: 0, beacon: false }, tried: 4, failed: 0 }))
    expect(read().gnosisServers).toEqual(afterGnosis)
    expect(read().ethereumServers).not.toEqual(ethereum)
  })

  it('counts nothing for a report of servers whose words or counts are not the closed ones, and no address, key or text of a server reaches the section', () => {
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    const before = JSON.stringify(section())
    const take = hostReportOf(principal as string)
    const good = serversReport('gnosis', { chosen: { kind: 'orivon', own: 0, beacon: false }, tried: 1, failed: 1, last: 'refused' })
    for (const bad of [{ serversKind: 'https://eth.example/FAKE-KEY' }, { serversLast: 'answered 401 for https://eth.example/FAKE-KEY' }, { serversTried: MAX_REPORTED_CALLS + 1 }, { serversOwn: MAX_OWN_SERVERS + 1 }, { serversChain: 'sepolia' }, { serversChain: 'hoodi' }]) take?.({ ...good, ...bad })
    expect(JSON.stringify(section())).toBe(before)
    expect(JSON.stringify(section())).not.toMatch(/FAKE-KEY|https|eth\.example/)
  })

  it('declares every word it states, whatever the last failure was, and stays within the limits of a section', () => {
    installReportSection(HELIOS_PACKET.name, ORIGIN)
    const take = hostReportOf(principal as string)
    for (const last of SERVER_PROBLEMS) {
      for (const chain of ['ethereum', 'gnosis'] as const) {
        take?.(serversReport(chain, { chosen: { kind: 'custom', own: MAX_OWN_SERVERS, beacon: true }, tried: MAX_REPORTED_CALLS, failed: MAX_REPORTED_CALLS, last }))
        expect(section(), `the section is not left out after ${last} on ${chain}`).toBeDefined()
        expect((section() as Record<string, { last: string }>)[`${chain}Servers`]?.last, chain).toBe(last)
      }
    }
    for (const outcome of ['answered', 'split', 'tooWide', 'tooSlow', 'tooLarge', 'failed'] as const) for (const chain of ['ethereum', 'gnosis'] as const) noteLogRead(chain, outcome)
    expect(packageSections()[HELIOS_PACKET.name]).toBeDefined()
    expect(Buffer.byteLength(JSON.stringify(section()))).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
  })
})
