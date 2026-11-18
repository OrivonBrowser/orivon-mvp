import { describe, expect, it } from 'vitest'
import { MAX_CONVERSATIONS, MAX_CONVERSATION_BYTES, NO_FAILURES, MAX_STEP_THINKING_CHARS, MAX_STORED_BYTES, MAX_TASKS_KEPT, MAX_TITLE_CHARS, MAX_WORDED_STEPS, compactTask, conversationBytes, countTasks, hasRoom, isOpen, makeRoom, pruneToCaps, titleOf, withTask } from '../bounds.js'
import type { StoredConversation, StoredStep, StoredTask, TaskState } from '../bounds.js'
import { MAX_TASK_STEPS } from '../budget.js'
import { worstStep, worstTask, worstThoughtfulTask } from './records.js'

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
    expect(counts).toEqual({ done: 1, stopped: 1, paused: 1, stepLimit: 1, tokenLimit: 1, failed: 1, running: 1, steps: 3, tokens: 122, failures: { ...NO_FAILURES, unavailable: 1 } })
    expect(JSON.stringify(counts)).not.toContain('secret')
  })

  it('counts none for conversations that never ran a task', () => {
    expect(countTasks([conversation('a', 1)])).toEqual({ done: 0, stopped: 0, paused: 0, stepLimit: 0, tokenLimit: 0, failed: 0, running: 0, steps: 0, tokens: 0, failures: NO_FAILURES })
  })

  it('counts the failed ones by how the call to the model ended each, the budget apart from every other limit, and an ending it does not know as unavailable', () => {
    const failed = (id: string, error?: string): StoredTask => ({ ...task(id, 'failed'), ...(error === undefined ? {} : { error: error as never }) })
    const all: StoredConversation[] = [{ ...conversation('a', 1), tasks: [failed('t1', 'budget'), failed('t2', 'limit'), failed('t3', 'limit'), failed('t4', 'timeout'), failed('t5', 'sk-secret'), failed('t6'), task('t7', 'done')] }]
    const counts = countTasks(all)
    expect(counts.failed).toBe(6)
    expect(counts.failures).toEqual({ ...NO_FAILURES, budget: 1, limit: 2, timeout: 1, unavailable: 2 })
    expect(JSON.stringify(counts)).not.toContain('secret')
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

describe('the record of a long task', () => {
  const steer: StoredStep = { kind: 'steer', text: 'use blue' }
  const restore: StoredStep = { kind: 'restore', text: 'Put the workspace back to how it was before step 3.' }
  const longTask = (): StoredTask => task('t', 'done', 9, [...Array.from({ length: 4 }, (_, n) => worstStep(n)), steer, restore, ...Array.from({ length: 24 }, (_, n) => worstStep(n + 4))])

  it('keeps the words of the newest steps, and of the older ones only what each called, how it ended and the tokens it spent', () => {
    const given = longTask()
    const compacted = compactTask(given, MAX_WORDED_STEPS)
    const older = given.steps.length - MAX_WORDED_STEPS
    expect(compacted.compacted).toBe(older)
    expect(compacted.steps).toHaveLength(given.steps.length)
    expect(compacted.steps.slice(older)).toEqual(given.steps.slice(older))
    expect(compacted.steps.slice(0, older).map((step) => step.text)).toEqual(Array(older).fill(''))
    expect(compacted.steps[0]).toEqual({ kind: 'model', text: '', tokens: 30_000, calls: Array.from({ length: 8 }, () => ({ id: '', name: 'n'.repeat(64), outcome: 'ok', summary: '' })) })
    expect(compacted.steps[4]).toEqual({ kind: 'steer', text: '' })
    expect(compacted.steps[5]).toEqual({ kind: 'restore', text: '' })
    expect(compacted.tokens).toBe(given.tokens)
  })

  it('leaves a task of few steps alone, and gives the same record however often it is asked for', () => {
    const short = task('t', 'done', 0, [model('a'), model('b')])
    expect(compactTask(short, MAX_WORDED_STEPS)).toBe(short)
    const once = compactTask(longTask(), MAX_WORDED_STEPS)
    expect(compactTask(once, MAX_WORDED_STEPS)).toBe(once)
    const grown = compactTask({ ...once, steps: [...once.steps, worstStep(99)] }, MAX_WORDED_STEPS)
    expect(grown.compacted).toBe((once.compacted ?? 0) + 1)
    expect(grown.steps.slice(0, once.compacted)).toEqual(once.steps.slice(0, once.compacted))
  })

  it('never takes a step back to its words once it has none, and drops them all on request', () => {
    const once = compactTask(longTask(), MAX_WORDED_STEPS)
    expect(compactTask(once, 40).compacted).toBe(once.compacted)
    const none = compactTask(once, 0)
    expect(none.compacted).toBe(none.steps.length)
    expect(none.steps.every((step) => step.text === '' && (step.kind !== 'model' || step.calls.every((call) => call.summary === '' && call.id === '')))).toBe(true)
  })

  it('bounds a task of the most steps, each at its largest, to about 150 KiB, where it would be about 450 KiB', () => {
    const given = worstTask('t')
    expect(given.steps).toHaveLength(MAX_TASK_STEPS)
    const whole = conversationBytes({ ...conversation('a', 1), tasks: [given] })
    expect(whole).toBeGreaterThan(400 * 1024)
    const kept = withTask(conversation('a', 1), given)
    expect(conversationBytes(kept)).toBeLessThan(160 * 1024)
    expect(kept.tasks?.[0]).toMatchObject({ compacted: MAX_TASK_STEPS - MAX_WORDED_STEPS, tokens: given.tokens })
    expect(kept.tasks?.[0]?.steps.slice(-MAX_WORDED_STEPS)).toEqual(given.steps.slice(-MAX_WORDED_STEPS))
  })

  it('bounds a task each time it is written, so the record of a task that is still running stays small', () => {
    let held = conversation('a', 1)
    for (let steps = 1; steps <= MAX_TASK_STEPS; steps++) held = withTask(held, worstTask('t', 1, steps))
    expect(held.tasks).toHaveLength(1)
    expect(conversationBytes(held)).toBeLessThan(160 * 1024)
    expect(held.tasks?.[0]?.compacted).toBe(MAX_TASK_STEPS - MAX_WORDED_STEPS)
  })
})

describe('the reasoning a record keeps', () => {
  const thought = (thinking: string): StoredStep => ({ kind: 'model', text: '', tokens: 1, calls: [], thinking })
  const thinkingOf = (step: StoredStep | undefined): string | undefined => step?.kind === 'model' ? step.thinking : undefined

  it('counts toward the bytes of the conversation, in bytes and not in characters', () => {
    const none = conversationBytes(withTask(conversation('a', 1), task('t', 'done', 0, [thought('')])))
    expect(conversationBytes(withTask(conversation('a', 1), task('t', 'done', 0, [thought('abc')])))).toBe(none + 3)
    expect(conversationBytes(withTask(conversation('a', 1), task('t', 'done', 0, [thought('é€')])))).toBe(none + 2 + 3)
  })

  it('is kept for the newest steps with their words, and dropped from every older one', () => {
    const given = task('t', 'done', 0, Array.from({ length: MAX_WORDED_STEPS + 5 }, (_, n) => thought(`thinking ${String(n)}`)))
    const kept = compactTask(given, MAX_WORDED_STEPS)
    expect(kept.steps.slice(0, 5).map(thinkingOf)).toEqual(Array(5).fill(undefined))
    expect(kept.steps.slice(5).map(thinkingOf)).toEqual(given.steps.slice(5).map(thinkingOf))
    expect(compactTask(kept, MAX_WORDED_STEPS)).toBe(kept)
    const none = compactTask(kept, 0)
    expect(none.steps.every((step) => thinkingOf(step) === undefined)).toBe(true)
  })

  it('leaves the mark of a thought the model did not share on the newest steps with their words, and on no older step', () => {
    const marked = (n: number): StoredStep => ({ kind: 'model', text: `step ${String(n)}`, tokens: 1, calls: [], thoughtUnshared: true })
    const given = task('t', 'done', 0, Array.from({ length: MAX_WORDED_STEPS + 5 }, (_, n) => marked(n)))
    const kept = compactTask(given, MAX_WORDED_STEPS)
    const markOf = (step: StoredStep | undefined): true | undefined => step?.kind === 'model' ? step.thoughtUnshared : undefined
    expect(kept.steps.slice(0, 5).map(markOf)).toEqual(Array(5).fill(undefined))
    expect(kept.steps.slice(5).map(markOf)).toEqual(Array(MAX_WORDED_STEPS).fill(true))
  })

  it('is dropped with the rest of the words from the tasks before the newest when a conversation is full', () => {
    const held = [worstThoughtfulTask('t1', 1, 60), worstThoughtfulTask('t2', 2, 60), worstThoughtfulTask('t3', 3, 60)].reduce(withTask, conversation('a', 1))
    expect(hasRoom(held)).toBe(false)
    const made = makeRoom(held)
    expect(hasRoom(made)).toBe(true)
    expect(made.tasks?.[0]?.steps.some((step) => thinkingOf(step) !== undefined)).toBe(false)
    expect(thinkingOf(made.tasks?.[2]?.steps.at(-1))).toBe('t'.repeat(MAX_STEP_THINKING_CHARS))
  })

  it('bounds a task of the most steps, each with the most reasoning, to about 190 KiB, where it would be about 640 KiB', () => {
    const given = worstThoughtfulTask('t')
    expect(conversationBytes({ ...conversation('a', 1), tasks: [given] })).toBeGreaterThan(600 * 1024)
    const kept = withTask(conversation('a', 1), given)
    expect(conversationBytes(kept)).toBeLessThan(200 * 1024)
    expect(kept.tasks?.[0]?.steps.filter((step) => thinkingOf(step) !== undefined)).toHaveLength(MAX_WORDED_STEPS)
    expect(thinkingOf(kept.tasks?.[0]?.steps.at(-1))).toHaveLength(MAX_STEP_THINKING_CHARS)
  })

  it('leaves room for a message after the most tasks of the most steps, each step at its largest with its reasoning', () => {
    const held = Array.from({ length: MAX_TASKS_KEPT }, (_, index) => worstThoughtfulTask(`t${String(index)}`, index)).reduce(withTask, conversation('a', 1))
    const made = makeRoom(held)
    expect(hasRoom(made)).toBe(true)
    expect(hasRoom({ ...made, messages: [...made.messages, { role: 'user', text: 'x'.repeat(8000) }] })).toBe(true)
    expect(made.tasks?.at(-1)).toBe(held.tasks?.at(-1))
  })

  it('stays inside what all the conversations may keep: the oldest go first, the one just written never', () => {
    const all = Array.from({ length: MAX_CONVERSATIONS }, (_, index) => withTask(conversation(`c${String(index)}`, index + 1), worstThoughtfulTask(`t${String(index)}`)))
    const whole = all.reduce((sum, each) => sum + conversationBytes(each), 0)
    expect(whole).toBeGreaterThan(MAX_STORED_BYTES)
    const { drop } = pruneToCaps(all, 'c0')
    expect(drop).not.toContain('c0')
    const left = all.filter((each) => !drop.includes(each.id))
    expect(left.reduce((sum, each) => sum + conversationBytes(each), 0)).toBeLessThanOrEqual(MAX_STORED_BYTES)
    expect(drop[0]).toBe('c1')
  })
})

describe('a conversation that its task records fill', () => {
  const messages = (text = 'hello'): StoredConversation => conversation('a', 1, text)
  const filled = (tasks: readonly StoredTask[]): StoredConversation => tasks.reduce(withTask, messages())

  it('is left as it is while it has room', () => {
    const held = filled([worstTask('t1')])
    expect(hasRoom(held)).toBe(true)
    expect(makeRoom(held)).toBe(held)
  })

  it('has the words of the older tasks dropped first, and keeps every task while that is enough', () => {
    const held = filled([worstTask('t1', 1, 60), worstTask('t2', 2, 60), worstTask('t3', 3, 60)])
    expect(hasRoom(held)).toBe(false)
    const made = makeRoom(held)
    expect(hasRoom(made)).toBe(true)
    expect(made.tasks?.map((each) => each.id)).toEqual(['t1', 't2', 't3'])
    expect(made.tasks?.map((each) => each.compacted)).toEqual([60, 60, 40])
    expect(made.tasks?.[2]).toBe(held.tasks?.[2])
    expect(made.messages).toBe(held.messages)
  })

  it('removes the oldest task records when that is not enough, never the newest, and keeps the messages', () => {
    const held = filled([worstTask('t1', 1), worstTask('t2', 2), worstTask('t3', 3), worstTask('t4', 4)])
    const made = makeRoom(held)
    expect(hasRoom(made)).toBe(true)
    expect(made.tasks?.map((each) => each.id)).toEqual(['t3', 't4'])
    expect(made.tasks?.[0]?.compacted).toBe(MAX_TASK_STEPS)
    expect(made.tasks?.[1]).toBe(held.tasks?.[3])
    expect(made.messages).toBe(held.messages)
  })

  it('takes a new message after the most tasks of the most steps, each step at its largest', () => {
    const held = filled(Array.from({ length: MAX_TASKS_KEPT }, (_, index) => worstTask(`t${String(index)}`, index)))
    expect(held.tasks).toHaveLength(MAX_TASKS_KEPT)
    expect(hasRoom(held)).toBe(false)
    const made = makeRoom(held)
    expect(hasRoom(made)).toBe(true)
    expect(made.tasks?.at(-1)).toBe(held.tasks?.at(-1))
    expect(hasRoom({ ...made, messages: [...made.messages, { role: 'user', text: 'x'.repeat(8000) }] })).toBe(true)
  })

  it('is still full when its messages are what fills it, with the newest task kept', () => {
    const held = { ...filled([worstTask('t1', 1), worstTask('t2', 2)]), messages: messages('x'.repeat(MAX_CONVERSATION_BYTES)).messages }
    const made = makeRoom(held)
    expect(hasRoom(made)).toBe(false)
    expect(made.tasks?.map((each) => each.id)).toEqual(['t2'])
  })

  it('has nothing to give when it holds one task or none', () => {
    const one = { ...filled([worstTask('t1')]), messages: messages('x'.repeat(MAX_CONVERSATION_BYTES)).messages }
    expect(makeRoom(one)).toBe(one)
    const none = messages('x'.repeat(MAX_CONVERSATION_BYTES))
    expect(makeRoom(none)).toBe(none)
  })
})
