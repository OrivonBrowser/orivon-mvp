// Which claims a row names: a protocol that serves several schemes reads its rows under the first, and a claim's handle names its scheme, so the row names the claim of each scheme its integration serves,
// and the host tells the claimant's rows from another integration's by them for a typed address of any of the schemes.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { acceptedRowSources, rowsOfClaim } from '../../../protocols/verifier-host/scheme-row-source.js'
import { followSchemeClaims, rowSourcesOf } from '../scheme-claims.js'

const ROW = { record: 'ipfs', id: 'main', mode: 'on', source: 'Mynet', note: 'verified' } as const

/** A protocol that serves `mynet://` and `mynettwo://` and brings one row. */
const reader = (id: string): Integration => ({ type: 'protocol', id, name: 'Reader', schemes: ['mynet', 'mynettwo'], identity: 'ipfs', loadRows: [ROW] }) as unknown as Integration

const entriesOf = (...declarations: readonly Integration[]): readonly IntegrationEntry[] => {
  const inputs: NewInstalled[] = declarations.flatMap((declaration) => [
    installed(declaration, 'mynet'),
    installed(declaration, 'mynettwo'),
    ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))
  ])
  return inputs.reduce((all, input) => accepted(add(all, input)), seeded())
}

const sourceOf = (entries: readonly IntegrationEntry[]) => ({ entries: () => entries, revocationOf: () => undefined, onChange: () => () => {} })

describe('the claims a row of a protocol that serves two schemes names', () => {
  it('are the claim of each scheme, so the rows are the claimant\'s for a typed address of either', () => {
    const entries = entriesOf(reader('reader'))
    const rows = acceptedRowSources(rowSourcesOf(sourceOf(entries)))
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    followSchemeClaims([sourceOf(entries)], addresses, () => {})
    const first = addresses.claimedSchemes().find((claim) => claim.scheme === 'mynet')
    const second = addresses.claimedSchemes().find((claim) => claim.scheme === 'mynettwo')
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(first?.by.row).not.toBe(second?.by.row)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.scheme).toBe('mynet')
    expect(rowsOfClaim(rows, first)).toEqual(rows)
    expect(rowsOfClaim(rows, second)).toEqual(rows)
  })

  it('are the claims of its own integration alone: another integration serving the same schemes is not asked in its place', () => {
    const entries = entriesOf(reader('reader'), reader('other'))
    const rows = acceptedRowSources(rowSourcesOf(sourceOf(entries)))
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    followSchemeClaims([sourceOf(entries)], addresses, () => {})
    const claimant = addresses.claimedSchemes().find((claim) => claim.scheme === 'mynettwo')
    expect(rows).toHaveLength(2)
    expect(rowsOfClaim(rows, claimant)).toHaveLength(1)
    expect(rowsOfClaim(rows, claimant)[0]?.claims).toContain(claimant?.by.row)
  })
})
