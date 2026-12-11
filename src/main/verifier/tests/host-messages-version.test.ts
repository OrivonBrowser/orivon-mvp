import { describe, expect, it } from 'vitest'
import { isHostReplyValue } from '../host-messages.js'

describe('isHostReplyValue, for the version of the content a mount followed', () => {
  const provenance = { host: 'a.eth', resolver: 'ens', root: { identity: 'cid:bafyfeed' }, pointers: [], ddoc: { status: 'met', refusals: [] }, mountedAt: 1 }

  it('takes a mount with no version, and one that names the update its identity was followed to', () => {
    expect(isHostReplyValue('mount', provenance)).toBe(true)
    expect(isHostReplyValue('mount', { ...provenance, version: 'bafyupdate' })).toBe(true)
    expect(isHostReplyValue('provenance', { ...provenance, version: 'bafyupdate' })).toBe(true)
  })

  it.each([
    ['a version that is no text', 5],
    ['an empty version', ''],
    ['a version with a space', 'update one'],
    ['a version with the quote that ends an entity tag', 'update"one'],
    ['a version with a line break', 'update\none'],
    ['a version with a control character that cannot be shown', 'update‮one'],
    ['a version past 128 characters', 'x'.repeat(129)]
  ])('refuses %s, the way the entity tag a row names it for refuses it', (_what, version) => {
    expect(isHostReplyValue('mount', { ...provenance, version })).toBe(false)
  })

  it('takes a version of exactly 128 characters', () => {
    expect(isHostReplyValue('mount', { ...provenance, version: 'x'.repeat(128) })).toBe(true)
  })
})
