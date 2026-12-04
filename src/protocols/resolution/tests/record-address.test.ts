import { describe, expect, it } from 'vitest'
import { recordAddressOf } from '../record-address.js'
import type { NameRecord } from '../records.js'

import { referenceCid, parseReference } from '../../swarm/reference.js'

const CID = referenceCid(parseReference('ab'.repeat(32)) as NonNullable<ReturnType<typeof parseReference>>)

const swarm = (cid: string): Pick<NameRecord, 'type' | 'pointer'> => ({ type: 'contenthash', pointer: { kind: 'swarm', cid } })

describe('the address a record that names content by an id of its own gives a row', () => {
  it('is the id as the record writes it, and the content it names', () => {
    const address = recordAddressOf(swarm(CID))
    expect(address?.written).toBe(CID)
    expect(address?.noun).toBe('content')
    expect(address?.spelledAs(CID)).toBe(true)
    expect(address?.spelledAs(CID.toUpperCase())).toBe(false)
  })

  it('accepts only the identity the id names: a report of another content, or of no form of the record type, is refused', () => {
    const address = recordAddressOf(swarm(CID))
    expect(address?.identifies(`cid:${CID}`)).toBe(true)
    expect(address?.identifies(`cid:${referenceCid(parseReference('cd'.repeat(32)) as NonNullable<ReturnType<typeof parseReference>>)}`)).toBe(false)
    expect(address?.identifies('btih:00')).toBe(false)
  })
})
