// What the host answers to a read of a block, of who provides a content id and of the signed record of a name, and what main accepts of it: bytes within the
// bound, a list of peer ids that are letters and digits, and a record whose end is a count; or a failure of a known kind.

import { describe, expect, it } from 'vitest'
import { isHostReplyValue } from '../host-messages.js'

const BOUND = 2 * 1024 * 1024
const RECORD_BOUND = 10 * 1024
const PEER = '12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'

describe('isHostReplyValue for a block', () => {
  const valid = (reply: unknown): boolean => isHostReplyValue('ipfs-block', reply)

  it('accepts bytes up to what a read answers, and a failure of a known kind', () => {
    expect(valid({ ok: true, bytes: new Uint8Array(0) })).toBe(true)
    expect(valid({ ok: true, bytes: new Uint8Array(BOUND) })).toBe(true)
    expect(valid({ ok: false, failure: 'unverifiable', reason: 'not the block the content id names' })).toBe(true)
  })

  it('refuses a block past the bound, text in place of bytes, and a failure of no known kind', () => {
    expect(valid({ ok: true, bytes: new Uint8Array(BOUND + 1) })).toBe(false)
    expect(valid({ ok: true, bytes: 'abc' })).toBe(false)
    expect(valid({ ok: true })).toBe(false)
    expect(valid({ ok: false, failure: 'angry', reason: 'x' })).toBe(false)
  })
})

describe('isHostReplyValue for a lookup of providers', () => {
  const valid = (reply: unknown): boolean => isHostReplyValue('ipfs-providers', reply)
  const answer = (providers: unknown): unknown => ({ ok: true, providers })

  it('accepts a count, whether it ran to its end and peer ids of letters and digits, up to sixty-four', () => {
    expect(valid(answer({ count: 0, complete: true, peers: [] }))).toBe(true)
    expect(valid(answer({ count: 3, complete: false, peers: [PEER] }))).toBe(true)
    expect(valid(answer({ count: 200, complete: false, peers: Array.from({ length: 64 }, (_, index) => `peer${String(index)}`) }))).toBe(true)
    expect(valid({ ok: false, failure: 'limit', reason: 'running already' })).toBe(true)
  })

  it('refuses more than sixty-four peers, a peer id that is not letters and digits or is too long, and a count that is no count', () => {
    expect(valid(answer({ count: 65, complete: true, peers: Array.from({ length: 65 }, (_, index) => `peer${String(index)}`) }))).toBe(false)
    expect(valid(answer({ count: 1, complete: true, peers: ['<script>'] }))).toBe(false)
    expect(valid(answer({ count: 1, complete: true, peers: ['x'.repeat(101)] }))).toBe(false)
    expect(valid(answer({ count: 1, complete: true, peers: [7] }))).toBe(false)
    expect(valid(answer({ count: -1, complete: true, peers: [] }))).toBe(false)
    expect(valid(answer({ count: 1.5, complete: true, peers: [] }))).toBe(false)
    expect(valid(answer({ count: 1, complete: 'yes', peers: [] }))).toBe(false)
    expect(valid(answer({ count: 1, complete: true }))).toBe(false)
    expect(valid({ ok: true })).toBe(false)
  })
})

describe('isHostReplyValue for the record of a name', () => {
  const valid = (reply: unknown): boolean => isHostReplyValue('ipns-record', reply)
  const answer = (value: unknown): unknown => ({ ok: true, answer: value })
  const found = { state: 'found', record: new Uint8Array([1, 2]), value: '/ipfs/bafy', sequence: 3, validUntil: 1_900_000_000_000 }

  it('accepts a record with its value and end, a name with none, and one whose record ended', () => {
    expect(valid(answer(found))).toBe(true)
    expect(valid(answer({ ...found, sequence: undefined }))).toBe(true)
    expect(valid(answer({ state: 'none' }))).toBe(true)
    expect(valid(answer({ state: 'ended', sequence: 7, validUntil: 1_000 }))).toBe(true)
    expect(valid(answer({ state: 'ended', validUntil: 1_000 }))).toBe(true)
    expect(valid({ ok: false, failure: 'not-found', reason: 'x' })).toBe(true)
  })

  it('refuses a record past ten kilobytes, a value that is no text, an end that is no count, and what is neither found, none nor ended', () => {
    expect(valid(answer({ ...found, record: new Uint8Array(RECORD_BOUND) }))).toBe(true)
    expect(valid(answer({ ...found, record: new Uint8Array(RECORD_BOUND + 1) }))).toBe(false)
    expect(valid(answer({ ...found, value: 'x'.repeat(RECORD_BOUND + 1) }))).toBe(false)
    expect(valid(answer({ ...found, value: 7 }))).toBe(false)
    expect(valid(answer({ ...found, validUntil: -1 }))).toBe(false)
    expect(valid(answer({ ...found, validUntil: 1.5 }))).toBe(false)
    expect(valid(answer({ ...found, sequence: -2 }))).toBe(false)
    expect(valid(answer({ ...found, record: undefined }))).toBe(false)
    expect(valid(answer({ state: 'none', record: new Uint8Array(1) }))).toBe(false)
    expect(valid(answer({ state: 'ended' }))).toBe(false)
    expect(valid(answer({ state: 'ended', record: new Uint8Array(1), validUntil: 1 }))).toBe(false)
    expect(valid(answer({ state: 'lost' }))).toBe(false)
    expect(valid({ ok: true })).toBe(false)
  })
})
