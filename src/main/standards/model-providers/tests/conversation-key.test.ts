import { describe, expect, it } from 'vitest'
import { createConversationKeys } from '../conversation-key.js'

const CALLER = 'site:https://one.eth'
const OTHER = 'site:https://two.eth'

describe('the key a service is given for a conversation', () => {
  it('is the same for one caller and one id, and differs for another caller that chose the same id', () => {
    const keys = createConversationKeys(new Uint8Array(32).fill(7))
    expect(keys(CALLER, 'talk')).toBe(keys(CALLER, 'talk'))
    expect(keys(OTHER, 'talk')).not.toBe(keys(CALLER, 'talk'))
    expect(keys(CALLER, 'other talk')).not.toBe(keys(CALLER, 'talk'))
  })

  it('holds neither the caller nor the id the caller wrote, and is short enough for a cache key of any service', () => {
    const key = createConversationKeys()(CALLER, 'conversation-1')
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(key).not.toContain('conversation')
    expect(key).not.toContain('one.eth')
  })

  it('never makes one key of two different pairs that join into the same text', () => {
    const keys = createConversationKeys(new Uint8Array(32).fill(7))
    expect(keys('ab', 'c')).not.toBe(keys('a', 'bc'))
    expect(keys('a\0b', 'c')).not.toBe(keys('a', 'b\0c'))
  })

  it('depends on a key of its own: another key, another run, gives other keys for the same pair', () => {
    expect(createConversationKeys(new Uint8Array(32).fill(1))(CALLER, 'talk')).not.toBe(createConversationKeys(new Uint8Array(32).fill(2))(CALLER, 'talk'))
    expect(createConversationKeys()(CALLER, 'talk')).not.toBe(createConversationKeys()(CALLER, 'talk'))
  })
})
