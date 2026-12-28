// The spelling of an address comes from the verifier host, and main takes it for no more than a name an origin can be made from, or the words a refusal came with.

import { describe, expect, it } from 'vitest'
import { MAX_SOURCE_MESSAGE } from '../../../protocols/verifier-host/protocol.js'
import { isHostReplyValue } from '../host-messages.js'

describe('the reply to a request for the spelling of an address', () => {
  it('is accepted as a name in the form an origin\'s label is made from, and as a refusal with its words', () => {
    expect(isHostReplyValue('canonical', { ok: true, name: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' })).toBe(true)
    expect(isHostReplyValue('canonical', { ok: true, name: `0x${'0a'.repeat(20)}` })).toBe(true)
    expect(isHostReplyValue('canonical', { ok: false, reason: 'refused' })).toBe(true)
    expect(isHostReplyValue('canonical', { ok: false, reason: 'refused', refusal: 'the integration\'s words' })).toBe(true)
  })

  it('is refused for a name that is no spelling, and for words that are no text or too long', () => {
    for (const reply of [{ ok: true }, { ok: true, name: '' }, { ok: true, name: 'Upper' }, { ok: true, name: 'a b' }, { ok: true, name: 'a/b' }, { ok: true, name: 'x'.repeat(254) }, { ok: true, name: 7 },
      { ok: false }, { ok: false, reason: 7 }, { ok: false, reason: 'x'.repeat(MAX_SOURCE_MESSAGE + 1) }, { ok: false, reason: 'x', refusal: 7 }, { ok: false, reason: 'x', refusal: 'y'.repeat(MAX_SOURCE_MESSAGE + 1) },
      { name: 'ipfs' }, null, 'bafy', []]) {
      expect(isHostReplyValue('canonical', reply), JSON.stringify(reply)).toBe(false)
    }
  })

  it('is not taken for the reply to any other request, nor theirs for it', () => {
    expect(isHostReplyValue('name-forget', { ok: true, name: 'bafy' })).toBe(false)
    expect(isHostReplyValue('canonical', { forgotten: 1 })).toBe(false)
  })
})
