import { describe, expect, it } from 'vitest'
import { MAX_CONVERSATIONS, MAX_CONVERSATION_BYTES, MAX_STORED_BYTES, MAX_TITLE_CHARS, conversationBytes, hasRoom, pruneToCaps, titleOf } from '../bounds.js'
import type { StoredConversation } from '../bounds.js'

const conversation = (id: string, updatedAt: number, text = 'hello'): StoredConversation => ({ id, title: id, createdAt: updatedAt, updatedAt, messages: [{ role: 'user', text }] })

describe('the bounds of what the built-in agent keeps', () => {
  it('names its caps: forty conversations, four MiB in all, a quarter MiB for one', () => {
    expect([MAX_CONVERSATIONS, MAX_STORED_BYTES, MAX_CONVERSATION_BYTES]).toEqual([40, 4 * 1024 * 1024, 256 * 1024])
  })

  it('keeps everything while the caps hold', () => {
    const all = Array.from({ length: MAX_CONVERSATIONS }, (_, index) => conversation(`c${String(index)}`, index))
    expect(pruneToCaps(all, 'c0').drop).toEqual([])
  })

  it('drops the oldest conversation first when one more would pass the count', () => {
    const all = Array.from({ length: MAX_CONVERSATIONS + 2 }, (_, index) => conversation(`c${String(index)}`, 1000 - index))
    expect(pruneToCaps(all, 'c0').drop).toEqual(['c41', 'c40'])
  })

  it('drops the oldest until the bytes fit, however few conversations there are', () => {
    const big = 'x'.repeat(Math.floor(MAX_STORED_BYTES / 3) - 200)
    const all = [conversation('old', 1, big), conversation('mid', 2, big), conversation('new', 3, big), conversation('newest', 4, big)]
    const { drop } = pruneToCaps(all, 'newest')
    expect(drop).toEqual(['old'])
    const left = all.filter((each) => !drop.includes(each.id))
    expect(left.reduce((sum, each) => sum + conversationBytes(each), 0)).toBeLessThanOrEqual(MAX_STORED_BYTES)
  })

  it('never drops the conversation just written, even when it is the oldest by its time', () => {
    const all = Array.from({ length: MAX_CONVERSATIONS + 1 }, (_, index) => conversation(`c${String(index)}`, 100 + index))
    expect(pruneToCaps(all, 'c0').drop).toEqual(['c1'])
  })

  it('stops a conversation taking messages once it reaches its own cap', () => {
    expect(hasRoom(conversation('a', 1))).toBe(true)
    expect(hasRoom(conversation('a', 1, 'x'.repeat(MAX_CONVERSATION_BYTES)))).toBe(false)
  })

  it('counts a title and every message in bytes, not in characters', () => {
    const one = conversation('a', 1, 'é')
    expect(conversationBytes(one)).toBe(1 + 2 + 32)
  })

  it('titles a conversation by its first line, cut to a length the list can show', () => {
    expect(titleOf('\n  What is   a bundle?\nsecond line')).toBe('What is a bundle?')
    const long = titleOf('w'.repeat(200))
    expect(long.length).toBe(MAX_TITLE_CHARS)
    expect(long.endsWith('...')).toBe(true)
  })
})
