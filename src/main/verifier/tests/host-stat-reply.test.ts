// What the host answers to a question of what a path of IPFS content is and what main accepts of it: a kind that is a file or a directory and a size
// that is a count, or a failure of a known kind.

import { describe, expect, it } from 'vitest'
import { isHostReplyValue } from '../host-messages.js'

const valid = (reply: unknown): boolean => isHostReplyValue('ipfs-stat', reply)

describe('isHostReplyValue for a stat', () => {
  it('accepts a file or a directory with its size, and a failure of a known kind', () => {
    expect(valid({ ok: true, kind: 'directory', size: 4096 })).toBe(true)
    expect(valid({ ok: true, kind: 'file', size: 0 })).toBe(true)
    expect(valid({ ok: false, failure: 'unverifiable', reason: 'a block failed its hash' })).toBe(true)
  })

  it('refuses another kind, a size that is no count, and a reply that is not a stat', () => {
    expect(valid({ ok: true, kind: 'folder', size: 1 })).toBe(false)
    expect(valid({ ok: true, kind: 'file', size: -1 })).toBe(false)
    expect(valid({ ok: true, kind: 'file', size: 1.5 })).toBe(false)
    expect(valid({ ok: true, kind: 'file' })).toBe(false)
    expect(valid({ ok: true, entries: [], more: false })).toBe(false)
  })
})
