// The settings a proxy's sign-in blocked the bridge for: a block stands for the retry interval and then lapses, so the bridge is tried once more.

import { describe, expect, it } from 'vitest'
import { createSignInBlocks, SIGN_IN_RETRY_MS } from '../sign-in-blocks.js'

function clocked () {
  let now = 1_000
  return { blocks: createSignInBlocks(() => now), advance: (ms: number): void => { now += ms } }
}

describe('the settings a sign-in blocked the bridge for', () => {
  it('holds a setting blocked until the retry interval has passed, and no other', () => {
    const { blocks, advance } = clocked()
    expect(blocks.has('a')).toBe(false)
    blocks.add('a')
    expect(blocks.has('a')).toBe(true)
    expect(blocks.has('b')).toBe(false)
    advance(SIGN_IN_RETRY_MS - 1)
    expect(blocks.has('a')).toBe(true)
    advance(1)
    expect(blocks.has('a')).toBe(false)
  })

  it('blocks a setting again, for a whole interval, when the retry met the sign-in once more', () => {
    const { blocks, advance } = clocked()
    blocks.add('a')
    advance(SIGN_IN_RETRY_MS)
    expect(blocks.has('a')).toBe(false)
    blocks.add('a')
    advance(SIGN_IN_RETRY_MS - 1)
    expect(blocks.has('a')).toBe(true)
  })

  it('counts each block that lapsed, so that a pass sees the retry as a change of what it looked at', () => {
    const { blocks, advance } = clocked()
    const before = blocks.lapsed()
    blocks.add('a')
    expect(blocks.lapsed()).toBe(before)
    advance(SIGN_IN_RETRY_MS)
    expect(blocks.lapsed()).toBe(before + 1)
    expect(blocks.lapsed()).toBe(before + 1)
    blocks.add('a')
    blocks.add('b')
    advance(SIGN_IN_RETRY_MS)
    expect(blocks.lapsed()).toBe(before + 3)
  })

  it('holds a block for a scheme only a connection can answer for as long as the setting stands, though the interval passes', () => {
    const { blocks, advance } = clocked()
    const before = blocks.lapsed()
    blocks.add('a', true)
    blocks.add('b')
    advance(SIGN_IN_RETRY_MS * 100)
    expect(blocks.has('a')).toBe(true)
    expect(blocks.has('b')).toBe(false)
    expect(blocks.lapsed()).toBe(before + 1)
  })

  it('makes a block that the interval would lift stand for good when the retry met a scheme only a connection can answer', () => {
    const { blocks, advance } = clocked()
    blocks.add('a')
    advance(SIGN_IN_RETRY_MS)
    expect(blocks.has('a')).toBe(false)
    blocks.add('a', true)
    advance(SIGN_IN_RETRY_MS * 3)
    expect(blocks.has('a')).toBe(true)
    blocks.add('a')
    advance(SIGN_IN_RETRY_MS * 3)
    expect(blocks.has('a')).toBe(true)
  })

  it('keeps the interval long enough that a proxy that asks for a sign-in each time is met a few times an hour at most', () => {
    expect(SIGN_IN_RETRY_MS).toBeGreaterThanOrEqual(5 * 60_000)
  })
})
