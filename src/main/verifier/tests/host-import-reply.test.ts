// What the host answers to an import of a CAR and what main accepts of it: a root that is a base32 CIDv1, and counts, or a failure of a known kind.

import { describe, expect, it } from 'vitest'
import { isHostReplyValue } from '../host-messages.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const valid = (reply: unknown): boolean => isHostReplyValue('ipfs-import', reply)
const kept = { ok: true, imported: { cid: CID, blocks: 3, bytes: 4200 } }

describe('isHostReplyValue for an import', () => {
  it('accepts the root the node kept with the blocks and bytes it holds, and a failure of a known kind', () => {
    expect(valid(kept)).toBe(true)
    expect(valid({ ok: true, imported: { cid: CID, blocks: 0, bytes: 0 } })).toBe(true)
    for (const failure of ['refused', 'unavailable', 'unverifiable', 'limit', 'not-found']) expect(valid({ ok: false, failure, reason: 'why' }), failure).toBe(true)
  })

  it.each([
    ['a root that is no content id', { ok: true, imported: { cid: 'not a cid', blocks: 1, bytes: 1 } }],
    ['no root', { ok: true, imported: { blocks: 1, bytes: 1 } }],
    ['no counts', { ok: true, imported: { cid: CID } }],
    ['a negative count', { ok: true, imported: { cid: CID, blocks: -1, bytes: 1 } }],
    ['a count that is not whole', { ok: true, imported: { cid: CID, blocks: 1.5, bytes: 1 } }],
    ['the pin reply of another request', { ok: true, pin: { cid: CID } }],
    ['an unknown kind of failure', { ok: false, failure: 'weird', reason: 'why' }],
    ['a bare string', 'imported']
  ])('refuses %s', (_what, reply) => {
    expect(valid(reply)).toBe(false)
  })
})
