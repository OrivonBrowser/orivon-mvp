import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import { createIntegrationsService } from '../integrations-service.js'
import { createPackageNames } from '../package-names.js'
import { packagesOf } from '../packages.js'
import type { PackageDetail } from '../packages.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { profile } from './support.js'

// No built-in protocol descriptor exists in this build, so no line of the table names one. The Nym line stands in: it serves the protocol `always-on`, which has no row and no switch.
vi.mock('../builtins/packages.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../builtins/packages.js')>()
  const table = real.BUILTIN_PACKAGES.map((each) => each.name === 'orivon.nym' ? { ...each, protocols: ['always-on'] } : each)
  return { ...real, BUILTIN_PACKAGES: table, packagesHolding: (row: Parameters<typeof real.packagesHolding>[0]) => real.packagesHolding(row).map((each) => table.find((line) => line.name === each.name) ?? each) }
})

const PROTOCOL = { id: 'always-on', schemes: ['fixture'], topLevelDomains: [] as string[] }
const judged = (level: 1 | 2 | 3 | 4, by = `P${String(level)}`): IntegrationMark => ({ level, by })

function nymCard (markOf?: (entry: IntegrationEntry) => IntegrationMark | undefined): PackageDetail | undefined {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv(service))
  return packagesOf({ entries: service.entries(), names: createPackageNames({ userData: undefined }), protocols: [PROTOCOL], ...(markOf === undefined ? {} : { markOf }) }).find((each) => each.name === 'orivon.nym')
}

describe('the protocol a package serves with no row', () => {
  it('is a member that is always on, after the package\'s rows, with the package\'s mark and the addresses it opens', () => {
    const nym = nymCard()
    expect(nym?.members.map((member) => member.type)).toEqual(['tunnel', 'protocol'])
    expect(nym?.members[0]?.entry).toBe('builtin:nym')
    expect(nym?.members[1]).toEqual({ type: 'protocol', name: 'fixture://', alwaysOn: true, mark: 'nym' })
  })

  it('wears no mark of its own and is not counted: the mark of the package is its rows\'', () => {
    const nym = nymCard(() => judged(4))
    expect(nym?.members.some((member) => member.alwaysOn === true)).toBe(true)
    expect(nym?.members.filter((member) => member.alwaysOn === true).every((member) => !('levelMark' in member))).toBe(true)
    expect(nym?.levelMark).toEqual(judged(4))
    expect(nymCard((entry) => entry.id === 'builtin:nym' ? judged(3) : judged(4))).not.toHaveProperty('levelMark')
  })
})
