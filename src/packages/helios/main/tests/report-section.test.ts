import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { clearReportSections, packageSections } from '../../../../main/diagnostics/package-sections.js'
import { clearHostOffers, hostReportOf } from '../../../../main/integration-host/host-offer-hook.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { HELIOS_DECLARATION_ID } from '../../integration/declaration.js'
import { logReadReport } from '../../integration/log-read-counts.js'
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
})
