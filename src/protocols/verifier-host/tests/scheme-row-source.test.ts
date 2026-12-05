// Which rows are the claimant's: the rows of the integration that claims a scheme are told apart from another integration's by the claim's handle, never by the words a row is shown under.
import { describe, expect, it } from 'vitest'
import { acceptedRowSources, rowsOfClaim } from '../scheme-row-source.js'
import type { SchemeRowSource } from '../scheme-row-source.js'

const CLAIMANT = 'p00000000c001'
const IMPOSTOR = 'p00000000c002'
/** Two integrations that give their rows the same name and site, as any integration may. */
const row = (id: string, handle: string, claim: string | undefined): SchemeRowSource => ({ row: id, record: 'ipfs', scheme: 'ipfs', handle, ...(claim === undefined ? {} : { claim }), name: 'IPFS reader', site: 'reader.example' })
const claimed = { scheme: 'ipfs', identity: 'ipfs', by: { row: CLAIMANT, name: 'IPFS reader', site: 'reader.example' } }

describe('the rows an integration that claims a scheme reads', () => {
  it('are the rows that name its claim, and none of another integration\'s that carry the same words', () => {
    const own = row('https://a.example#d@ipfs', 'p00000000a001', CLAIMANT)
    const other = row('https://b.example#d@ipfs', 'p00000000a002', IMPOSTOR)
    expect(rowsOfClaim([other, own], claimed)).toEqual([own])
    expect(rowsOfClaim([other], claimed)).toEqual([])
  })

  it('are none for a row that names no claim, however its words read', () => {
    expect(rowsOfClaim([row('https://a.example#d@ipfs', 'p00000000a001', undefined)], claimed)).toEqual([])
  })

  it('are none of another record type, and none for a scheme with no identity or no claim', () => {
    const own = row('https://a.example#d@ipfs', 'p00000000a001', CLAIMANT)
    expect(rowsOfClaim([{ ...own, record: 'bzz' }], claimed)).toEqual([])
    expect(rowsOfClaim([own], { by: claimed.by })).toEqual([])
    expect(rowsOfClaim([own], undefined)).toEqual([])
  })

  it('reaches the host only as a handle: a claim that is no handle is dropped', () => {
    const wire = { ...row('https://a.example#d@ipfs', 'p00000000a001', CLAIMANT) }
    expect(acceptedRowSources([wire])[0]?.claim).toBe(CLAIMANT)
    expect(acceptedRowSources([{ ...wire, claim: 'not a handle' }])[0]).not.toHaveProperty('claim')
    expect(acceptedRowSources([{ ...wire, claim: 5 }])[0]).not.toHaveProperty('claim')
  })
})
