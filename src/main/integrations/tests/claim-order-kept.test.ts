import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { claimIdentityOf, moveClaim } from '../../../integrations/claim-order.js'
import { claimedSchemes } from '../../../integrations/claimed-schemes.js'
import type { EntryRef, IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, installedId, seeded } from '../../../integrations/tests/fixtures.js'
import { declarationHashOf, readIntegrations } from '../../../loader/manifest/integrations.js'
import { parseInstalledEntries, serializeInstalled } from '../entry-codec.js'
import { repaired } from '../registry-assembly.js'

const none = (): undefined => undefined
/** A protocol as the loader reads it out of a manifest, so the hash a file keeps for it is the one a read of the file finds. */
function protocolOf (id: string, schemes: readonly string[], identity?: string): Integration {
  const read = readIntegrations({ integrations: [{ type: 'protocol', id, name: id.toUpperCase(), schemes, ...(identity === undefined ? {} : { identity }) }] }, true)
  return read.integrations?.[0] as Integration
}
const row = (id: string, scheme: string, identity: string) => { const declaration = protocolOf(id, [scheme], identity); return installed(declaration, scheme, { declarationHash: declarationHashOf(declaration) }) }
const schemesOf = (entries: readonly IntegrationEntry[]): string[] => claimedSchemes(entries, none).map((claim) => claim.scheme)
const refOf = (id: string, scheme: string): EntryRef => ({ id: installedId(id), key: scheme })
const sharing = (entries: readonly IntegrationEntry[], identity: string): EntryRef[] => claimedSchemes(entries, none).filter((claim) => claim.identity === identity).map((claim) => ({ id: claim.row, key: claim.scheme }))

describe('the order is kept with the profile', () => {
  it('survives a restart: the installed rows written and read again, and the lists closed as a start closes them', () => {
    const entries = seeded(row('a', 'anet', 'ipfs'), row('b', 'bnet', 'ipfs'), row('c', 'cnet', 'ipfs'))
    const moved = accepted(moveClaim(entries, refOf('c', 'cnet'), sharing(entries, 'ipfs'), 0))
    expect(schemesOf(moved)).toEqual(['cnet', 'anet', 'bnet'])
    const read = parseInstalledEntries(JSON.parse(serializeInstalled(moved)).entries)
    expect(schemesOf(repaired(read.entries))).toEqual(['cnet', 'anet', 'bnet'])
    // A file written in another order than the rows hold reads in the order they were numbered.
    const shuffled = parseInstalledEntries([...JSON.parse(serializeInstalled(moved)).entries].reverse())
    expect(schemesOf(repaired(shuffled.entries))).toEqual(['cnet', 'anet', 'bnet'])
  })

  it('reads the identity of a protocol row from its declaration and of no other row', () => {
    const rows = seeded(row('a', 'anet', 'ipfs'), installed({ type: 'link-scheme', id: 'links', name: 'Links', schemes: ['fixproto'], identity: 'ipfs' } as unknown as Integration, 'fixproto'))
    expect(rows.map((each) => claimIdentityOf(each))).toEqual(['ipfs', undefined])
  })
})
