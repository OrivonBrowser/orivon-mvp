import { describe, expect, it } from 'vitest'
import { clampServedFrom } from '../../../protocols/verifier-host/provenance-limits.js'
import { isHostReplyValue } from '../host-messages.js'

describe('isHostReplyValue, for the reader whose word checked a site\'s bytes', () => {
  const provenance = { host: 'a.eth', resolver: 'ens', root: { identity: 'cid:bafy' }, pointers: [], ddoc: { status: 'met', refusals: [] }, mountedAt: 1 }
  const reader = 'https://reader.example#reader@ipfs'

  it('accepts the row that gave the identity, by its id and the name it goes by', () => {
    expect(isHostReplyValue('mount', { ...provenance, servedFrom: { source: reader, checks: 'verified', checkedBy: { id: reader, name: 'IPFS Mynet reader' } } })).toBe(true)
  })

  it.each([['a bare id', reader], ['no name', { id: reader }], ['an id that is no text', { id: 5, name: 'x' }], ['an id too long', { id: 'x'.repeat(513), name: 'x' }], ['a name that cannot be shown', { id: reader, name: 'a\u202eb' }], ['a name too long', { id: reader, name: 'x'.repeat(121) }]])('refuses %s', (_what, checkedBy) => {
    expect(isHostReplyValue('mount', { ...provenance, servedFrom: { source: reader, checks: 'verified', checkedBy } })).toBe(false)
  })

  it('takes the reader of a key\'s CID as the reader of any identity, by its id and name within the caps, and cuts it to them as it cuts the reader that checked', () => {
    expect(isHostReplyValue('mount', { ...provenance, servedFrom: { source: reader, checks: 'unchecked', keyedBy: { id: reader, name: 'IPFS Mynet reader' } } })).toBe(true)
    expect(isHostReplyValue('mount', { ...provenance, servedFrom: { source: reader, checks: 'unchecked', keyedBy: { id: reader } } })).toBe(false)
    const named = { source: reader, checks: 'unchecked' as const, keyedBy: { id: reader, name: `IPFS ${'x'.repeat(200)}\u202e` } }
    expect(clampServedFrom(named).keyedBy?.name.length).toBeLessThanOrEqual(120)
    expect(isHostReplyValue('mount', { ...provenance, servedFrom: named })).toBe(false)
    expect(isHostReplyValue('mount', { ...provenance, servedFrom: clampServedFrom(named) })).toBe(true)
  })

  it('accepts the reply of a reader whose name the host cut to the caps, and keeps the row whole when it fits', () => {
    const named = { source: reader, checks: 'verified' as const, checkedBy: { id: reader, name: `IPFS ${'x'.repeat(200)}\u202e` } }
    const clamped = clampServedFrom(named)
    expect(clamped.checkedBy?.name.length).toBeLessThanOrEqual(120)
    expect(isHostReplyValue('mount', { ...provenance, servedFrom: named })).toBe(false)
    expect(isHostReplyValue('mount', { ...provenance, servedFrom: clamped })).toBe(true)
    const fits = { source: reader, checks: 'verified' as const, checkedBy: { id: reader, name: 'IPFS Mynet reader' } }
    expect(clampServedFrom(fits)).toBe(fits)
  })

  it('takes the reader a read of a record names as a row id of the caps and nothing else, so a row too long to rate fails the read', () => {
    const fetched = { ok: true, bytes: new Uint8Array(4), identity: 'cid:bafy' }
    expect(isHostReplyValue('record-fetch', fetched)).toBe(true)
    expect(isHostReplyValue('record-fetch', { ...fetched, checkedBy: reader })).toBe(true)
    for (const checkedBy of ['', 'x'.repeat(513), 5]) expect(isHostReplyValue('record-fetch', { ...fetched, checkedBy }), String(checkedBy)).toBe(false)
  })
})
