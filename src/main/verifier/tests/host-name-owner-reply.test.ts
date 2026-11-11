// The owner of a name comes from the verifier host with the registry and the entry that named it, and main takes them for no more than a
// registry and a name: the two words, and a name of the length a name has.

import { describe, expect, it } from 'vitest'
import { isHostReplyValue } from '../host-messages.js'

const OWNER = `0x${'ab'.repeat(20)}`
const answer = (over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ ok: true, owner: OWNER, wrapped: false, ipnsKey: null, registry: 'v2', entry: 'example.eth', provenance: { by: 'Helios', proven: true, block: 20_000_000 }, ...over })

describe('the reply to a read of who controls a name', () => {
  it('is accepted with the registry that named the owner and the name whose entry did', () => {
    expect(isHostReplyValue('name-owner', answer())).toBe(true)
    expect(isHostReplyValue('name-owner', answer({ registry: 'v1', entry: 'sub.example.eth' }))).toBe(true)
  })

  it('is refused without them, or with a registry that is neither, or an entry that is not a name', () => {
    const { registry, ...noRegistry } = answer()
    const { entry, ...noEntry } = answer()
    expect([registry, entry]).toEqual(['v2', 'example.eth'])
    expect(isHostReplyValue('name-owner', noRegistry)).toBe(false)
    expect(isHostReplyValue('name-owner', noEntry)).toBe(false)
    expect(isHostReplyValue('name-owner', answer({ registry: 'v3' }))).toBe(false)
    expect(isHostReplyValue('name-owner', answer({ entry: 7 }))).toBe(false)
    expect(isHostReplyValue('name-owner', answer({ entry: '' }))).toBe(false)
    expect(isHostReplyValue('name-owner', answer({ entry: 'Example.eth' }))).toBe(false)
    expect(isHostReplyValue('name-owner', answer({ entry: 'x'.repeat(300) + '.eth' }))).toBe(false)
    expect(isHostReplyValue('name-owner', answer({ entry: 'example.com' }))).toBe(false)
  })
})
