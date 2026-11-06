import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { MAX_CONVERSATIONS, MAX_STORED_BYTES } from '../bounds.js'
import type { StoredConversation } from '../bounds.js'
import { openConversationStore } from '../store.js'

const conversation = (id: string, updatedAt: number, text = 'hello'): StoredConversation => ({ id, title: `title ${id}`, createdAt: updatedAt, updatedAt, messages: [{ role: 'user', text }] })

describe('the conversations of the built-in agent, in the IndexedDB of its own session', () => {
  it('keeps a conversation, lists it newest first, and gives it back whole', async () => {
    const store = await openConversationStore(new IDBFactory())
    await store.save(conversation('a', 1))
    await store.save(conversation('b', 2))
    expect((await store.list()).map((each) => each.id)).toEqual(['b', 'a'])
    expect(await store.get('a')).toEqual(conversation('a', 1))
    expect(await store.get('missing')).toBeUndefined()
  })

  it('keeps what it kept across a reopen of the same database', async () => {
    const factory = new IDBFactory()
    await (await openConversationStore(factory)).save(conversation('a', 1))
    expect((await (await openConversationStore(factory)).list()).map((each) => each.id)).toEqual(['a'])
  })

  it('deletes the oldest conversations past the count and says how many it deleted', async () => {
    const store = await openConversationStore(new IDBFactory())
    for (let index = 0; index < MAX_CONVERSATIONS; index++) await store.save(conversation(`c${String(index)}`, index + 1))
    expect(await store.save(conversation('extra', 1000))).toEqual({ dropped: 1 })
    const ids = (await store.list()).map((each) => each.id)
    expect(ids).toHaveLength(MAX_CONVERSATIONS)
    expect(ids).toContain('extra')
    expect(ids).not.toContain('c0')
  })

  it('deletes the oldest conversations past the bytes, and never the one just written', async () => {
    const store = await openConversationStore(new IDBFactory())
    const big = 'x'.repeat(MAX_STORED_BYTES / 2 - 200)
    await store.save(conversation('old', 1, big))
    await store.save(conversation('mid', 2, big))
    expect(await store.save(conversation('new', 3, big))).toEqual({ dropped: 1 })
    expect((await store.list()).map((each) => each.id)).toEqual(['new', 'mid'])
    expect((await store.usage()).bytes).toBeLessThanOrEqual(MAX_STORED_BYTES)
  })

  it('removes one conversation and reports what it holds', async () => {
    const store = await openConversationStore(new IDBFactory())
    await store.save(conversation('a', 1))
    await store.save(conversation('b', 2))
    await store.remove('a')
    expect((await store.usage()).conversations).toBe(1)
    expect(await store.get('a')).toBeUndefined()
  })
})
