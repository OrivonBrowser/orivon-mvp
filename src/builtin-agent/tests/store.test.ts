import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { MAX_CONVERSATIONS, MAX_STORED_BYTES, NO_FAILURES } from '../bounds.js'
import type { StoredConversation, StoredTask } from '../bounds.js'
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

  describe('the tasks a conversation keeps', () => {
    const task = (id: string, state: StoredTask['state'], more: Partial<StoredTask> = {}): StoredTask => ({ id, after: 0, state, startedAt: 1, tokens: 100, steps: [{ kind: 'model', text: '', calls: [], tokens: 100 }], ...more })
    const withTasks = (id: string, tasks: readonly StoredTask[]): StoredConversation => ({ ...conversation(id, 1), tasks })

    it('counts them by how they ended, with their steps and tokens, in the usage it reports', async () => {
      const store = await openConversationStore(new IDBFactory())
      await store.save(withTasks('a', [task('1', 'done'), task('2', 'stopped'), task('3', 'step-limit')]))
      await store.save(withTasks('b', [task('4', 'token-limit'), task('5', 'failed'), task('6', 'paused'), task('7', 'running')]))
      expect((await store.usage()).tasks).toEqual({ done: 1, stopped: 1, paused: 1, stepLimit: 1, tokenLimit: 1, failed: 1, running: 1, steps: 7, tokens: 700, failures: { ...NO_FAILURES, unavailable: 1 } })
    })

    it('gives back the reasoning of a step as it kept it, after a reopen of the database', async () => {
      const factory = new IDBFactory()
      const thought = withTasks('a', [task('1', 'done', { steps: [{ kind: 'model', text: 'Reading.', calls: [], tokens: 5, thinking: 'I should <b>read</b> it first.' }] })])
      await (await openConversationStore(factory)).save(thought)
      expect(await (await openConversationStore(factory)).get('a')).toEqual(thought)
    })

    it('counts none for conversations that kept no task', async () => {
      const store = await openConversationStore(new IDBFactory())
      await store.save(conversation('a', 1))
      expect((await store.usage()).tasks).toEqual({ done: 0, stopped: 0, paused: 0, stepLimit: 0, tokenLimit: 0, failed: 0, running: 0, steps: 0, tokens: 0, failures: NO_FAILURES })
    })

    it('marks a task a restart cut off as stopped and interrupted, keeps its steps, and touches no other', async () => {
      const store = await openConversationStore(new IDBFactory())
      await store.save(withTasks('a', [task('1', 'done'), task('2', 'running'), task('3', 'paused')]))
      await store.save(conversation('b', 2))
      expect(await store.settleTasks()).toBe(2)
      const settled = (await store.get('a'))?.tasks
      expect(settled?.map((each) => [each.state, each.interrupted])).toEqual([['done', undefined], ['stopped', true], ['stopped', true]])
      expect(settled?.[1]?.steps).toHaveLength(1)
      expect(await store.get('b')).toEqual(conversation('b', 2))
      expect(await store.settleTasks()).toBe(0)
      expect((await store.usage()).tasks).toMatchObject({ done: 1, stopped: 2, running: 0, paused: 0 })
    })

    it('gives the task that started last across the conversations, and none once its conversation is deleted or when none has run', async () => {
      const store = await openConversationStore(new IDBFactory())
      expect(await store.latestTask()).toBeNull()
      await store.save(conversation('a', 1))
      expect(await store.latestTask()).toBeNull()
      await store.save(withTasks('a', [task('1', 'done', { startedAt: 10 })]))
      await store.save({ ...withTasks('b', [task('2', 'failed', { startedAt: 20 })]), messages: [{ role: 'user', text: 'second question' }] })
      expect(await store.latestTask()).toMatchObject({ state: 'failed', message: 'second question' })
      await store.remove('b')
      expect(await store.latestTask()).toMatchObject({ state: 'done', message: 'hello' })
      await store.remove('a')
      expect(await store.latestTask()).toBeNull()
    })

    it('counts the tasks among the bytes a conversation takes, so the caps hold for them', async () => {
      const store = await openConversationStore(new IDBFactory())
      const bare = conversation('a', 1)
      await store.save(bare)
      const before = (await store.usage()).bytes
      await store.save(withTasks('a', [task('1', 'done', { steps: [{ kind: 'steer', text: 'x'.repeat(500) }] })]))
      expect((await store.usage()).bytes).toBeGreaterThan(before + 500)
    })
  })
})
