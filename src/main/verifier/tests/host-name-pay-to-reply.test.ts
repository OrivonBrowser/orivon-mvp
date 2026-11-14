// The account a name is paid to comes from the verifier host as text and a source, and main takes it for no more than that: an account no
// longer than an address is, written in printable characters, or none, and a source the person can be told of.

import { describe, expect, it } from 'vitest'
import { MAX_ANSWERED_BY, MAX_PAY_RECIPIENT, MAX_SOURCE_MESSAGE } from '../../../protocols/verifier-host/protocol.js'
import { isHostReplyValue } from '../host-messages.js'

describe('isHostReplyValue, for the account a name is paid to', () => {
  const answer = (over: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ ok: true, recipient: `0x${'ab'.repeat(20)}`, provenance: { by: 'Helios', proven: true, block: 20_000_000 }, ...over })
  const valid = (reply: unknown): boolean => isHostReplyValue('name-pay-to', reply)

  it('accepts an account, no account, an unproven source named as the person sees it, and a read with no block', () => {
    expect(valid(answer())).toBe(true)
    expect(valid(answer({ recipient: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' }))).toBe(true)
    expect(valid(answer({ recipient: null }))).toBe(true)
    expect(valid(answer({ provenance: { by: 'dRPC', proven: false } }))).toBe(true)
    expect(valid(answer({ provenance: { by: 'x'.repeat(MAX_ANSWERED_BY), proven: false, block: 0 } }))).toBe(true)
    expect(valid(answer({ recipient: 'a'.repeat(MAX_PAY_RECIPIENT) }))).toBe(true)
  })

  it.each([
    ['an account that is not text', { recipient: 7 }],
    ['an account that is missing', { recipient: undefined }],
    ['an empty account, which would claim one', { recipient: '' }],
    ['an account past the longest an address is', { recipient: 'a'.repeat(MAX_PAY_RECIPIENT + 1) }],
    ['an account with a space or a control character in it', { recipient: '0xab cd' }],
    ['an account a person could not read', { recipient: '0xab\u202ecd' }],
    ['a source that is not a record', { provenance: 'Helios' }],
    ['a source with no name', { provenance: { by: '', proven: true } }],
    ['a source named past the limit', { provenance: { by: 'x'.repeat(MAX_ANSWERED_BY + 1), proven: true } }],
    ['a source named with a control character', { provenance: { by: 'Hel\u202eios', proven: true } }],
    ['a proof that is not a boolean', { provenance: { by: 'Helios', proven: 'yes' } }],
    ['a block that is negative', { provenance: { by: 'Helios', proven: true, block: -1 } }],
    ['a block that is not a whole number', { provenance: { by: 'Helios', proven: true, block: 1.5 } }]
  ])('refuses %s', (_what, over) => {
    expect(valid(answer(over))).toBe(false)
  })

  it('accepts a failure of a known kind, refuses another or a reason past the limit, and takes no other kind of reply for this one', () => {
    for (const failure of ['refused', 'unavailable', 'unverifiable', 'not-found']) expect(valid({ ok: false, failure, reason: 'why' })).toBe(true)
    expect(valid({ ok: false, failure: 'weird', reason: 'why' })).toBe(false)
    expect(valid({ ok: false, failure: 'unavailable', reason: 'x'.repeat(MAX_SOURCE_MESSAGE + 1) })).toBe(false)
    expect(valid(null)).toBe(false)
    expect(isHostReplyValue('name-records', answer())).toBe(false)
    expect(isHostReplyValue('name-owner', answer())).toBe(false)
  })
})
