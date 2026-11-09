import { describe, expect, it } from 'vitest'
import { MAX_CONVERSATIONS, MAX_CONVERSATION_BYTES, MAX_STORED_BYTES, MAX_TASKS_KEPT, MAX_TITLE_CHARS, conversationBytes, countTasks, hasRoom, isOpen, pruneToCaps, titleOf, withTask } from '../bounds.js'
import type { StoredConversation, StoredStep, StoredTask, TaskState } from '../bounds.js'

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

const task = (id: string, state: TaskState, tokens = 0, steps: StoredTask['steps'] = []): StoredTask => ({ id, after: 0, state, startedAt: 1, tokens, steps })
const model = (text = '', tokens = 10): StoredTask['steps'][number] => ({ kind: 'model', text, calls: [], tokens })

describe('the tasks a conversation keeps', () => {
  it('calls a task open while it runs or is paused, and ended in every other state', () => {
    expect((['running', 'paused'] as const).map(isOpen)).toEqual([true, true])
    expect((['done', 'stopped', 'step-limit', 'token-limit', 'failed'] as const).map(isOpen)).toEqual([false, false, false, false, false])
  })

  it('counts them by how they ended, with the steps and tokens of all, and never says what they were about', () => {
    const all: StoredConversation[] = [
      { ...conversation('a', 1), tasks: [task('t1', 'done', 100, [model(), model()]), task('t2', 'stopped', 5, [model()]), task('t3', 'step-limit', 7)] },
      { ...conversation('b', 2), tasks: [task('t4', 'token-limit', 9), task('t5', 'failed'), task('t6', 'paused'), task('t7', 'running', 1, [{ kind: 'steer', text: 'secret words' }])] },
      conversation('c', 3)
    ]
    const counts = countTasks(all)
    expect(counts).toEqual({ done: 1, stopped: 1, paused: 1, stepLimit: 1, tokenLimit: 1, failed: 1, running: 1, steps: 3, tokens: 122 })
    expect(JSON.stringify(counts)).not.toContain('secret')
  })

  it('counts none for conversations that never ran a task', () => {
    expect(countTasks([conversation('a', 1)])).toEqual({ done: 0, stopped: 0, paused: 0, stepLimit: 0, tokenLimit: 0, failed: 0, running: 0, steps: 0, tokens: 0 })
  })

  it('counts the bytes of a task toward the conversation, steps and calls included', () => {
    const bare = conversation('a', 1)
    const withSteps = withTask(bare, task('t', 'done', 0, [model('é'), { kind: 'steer', text: 'ab' }, { kind: 'model', text: '', tokens: 1, calls: [{ id: 'c1', name: 'read', outcome: 'ok', summary: 'abc' }] }]))
    expect(conversationBytes(withSteps)).toBeGreaterThan(conversationBytes(bare) + 2 + 2 + 2 + 4 + 3)
  })

  it('counts the steps of a plan a call kept as well', () => {
    const call = { id: 'c1', name: 'plan', outcome: 'ok' as const, summary: '' }
    const step = (plan?: readonly { code: string, fn: string }[]): StoredStep => ({ kind: 'model', text: '', tokens: 1, calls: [plan === undefined ? call : { ...call, plan }] })
    const bare = conversationBytes(withTask(conversation('a', 1), task('t', 'done', 0, [step()])))
    const planned = conversationBytes(withTask(conversation('a', 1), task('t', 'done', 0, [step([{ code: 'IPFS_0_2', fn: 'add' }])])))
    expect(planned).toBe(bare + 'IPFS_0_2'.length + 'add'.length)
  })

  it('replaces a task by its id and keeps only the newest ones', () => {
    let held = conversation('a', 1)
    for (let index = 0; index < MAX_TASKS_KEPT + 3; index++) held = withTask(held, task(`t${String(index)}`, 'done'))
    expect(held.tasks).toHaveLength(MAX_TASKS_KEPT)
    expect(held.tasks?.[0]?.id).toBe('t3')
    held = withTask(held, task('t10', 'stopped'))
    expect(held.tasks).toHaveLength(MAX_TASKS_KEPT)
    expect(held.tasks?.find((each) => each.id === 't10')?.state).toBe('stopped')
  })
})
