// Which rows are the claimant's: the rows of the integration that claims a scheme are told apart from another integration's by the claim's handle, never by the words a row is shown under.
import { describe, expect, it } from 'vitest'
import { acceptedRowSources, rowsOfClaim } from '../scheme-row-source.js'
import type { SchemeRowSource } from '../scheme-row-source.js'

const CLAIMANT = 'p00000000c001'
/** The claimant's claim of a second scheme it serves: a handle names its scheme, so it is another handle. */
const CLAIMANT_SECOND = 'p00000000c003'
const IMPOSTOR = 'p00000000c002'
/** Two integrations that give their rows the same name and site, as any integration may. The rows are filed under the first scheme, and name the claim of each scheme their integration serves. */
const row = (id: string, handle: string, ...claims: string[]): SchemeRowSource => ({ row: id, record: 'ipfs', scheme: 'ipfs', handle, ...(claims.length === 0 ? {} : { claims }), name: 'IPFS reader', site: 'reader.example' })
const claimed = { scheme: 'ipfs', identity: 'ipfs', by: { row: CLAIMANT, name: 'IPFS reader', site: 'reader.example' } }
const claimedSecond = { scheme: 'ipns', identity: 'ipfs', by: { row: CLAIMANT_SECOND, name: 'IPFS reader', site: 'reader.example' } }

describe('the rows an integration that claims a scheme reads', () => {
  it('are the rows that name its claim, and none of another integration\'s that carry the same words', () => {
    const own = row('https://a.example#d@ipfs', 'p00000000a001', CLAIMANT, CLAIMANT_SECOND)
    const other = row('https://b.example#d@ipfs', 'p00000000a002', IMPOSTOR)
    expect(rowsOfClaim([other, own], claimed)).toEqual([own])
    expect(rowsOfClaim([other], claimed)).toEqual([])
  })

  it('are the same for the claim of each scheme the integration serves, though a row is filed under the first', () => {
    const own = row('https://a.example#d@ipfs', 'p00000000a001', CLAIMANT, CLAIMANT_SECOND)
    const other = row('https://b.example#d@ipfs', 'p00000000a002', IMPOSTOR)
    expect(rowsOfClaim([other, own], claimedSecond)).toEqual([own])
    expect(rowsOfClaim([other], claimedSecond)).toEqual([])
  })

  it('are none for the claim of a scheme another integration holds, though the row names the same scheme', () => {
    const own = row('https://a.example#d@ipfs', 'p00000000a001', CLAIMANT)
    expect(rowsOfClaim([own], { ...claimedSecond, by: { ...claimedSecond.by, row: IMPOSTOR } })).toEqual([])
  })

  it('are none for a row that names no claim, however its words read', () => {
    expect(rowsOfClaim([row('https://a.example#d@ipfs', 'p00000000a001')], claimed)).toEqual([])
  })

  it('are none of another record type, and none for a scheme with no identity or no claim', () => {
    const own = row('https://a.example#d@ipfs', 'p00000000a001', CLAIMANT)
    expect(rowsOfClaim([{ ...own, record: 'bzz' }], claimed)).toEqual([])
    expect(rowsOfClaim([own], { by: claimed.by })).toEqual([])
    expect(rowsOfClaim([own], undefined)).toEqual([])
  })

  it('reach the host only as handles: a claim that is no handle is dropped, and so is a list that is none', () => {
    const wire = { ...row('https://a.example#d@ipfs', 'p00000000a001', CLAIMANT, CLAIMANT_SECOND) }
    expect(acceptedRowSources([wire])[0]?.claims).toEqual([CLAIMANT, CLAIMANT_SECOND])
    expect(acceptedRowSources([{ ...wire, claims: [CLAIMANT, 'not a handle', 5, CLAIMANT] }])[0]?.claims).toEqual([CLAIMANT])
    expect(acceptedRowSources([{ ...wire, claims: ['not a handle'] }])[0]).not.toHaveProperty('claims')
    expect(acceptedRowSources([{ ...wire, claims: CLAIMANT }])[0]).not.toHaveProperty('claims')
    expect(acceptedRowSources([{ ...wire, claims: Array.from({ length: 40 }, (_, index) => `p${String(index).padStart(11, '0')}`) }])[0]?.claims).toHaveLength(16)
  })
})
