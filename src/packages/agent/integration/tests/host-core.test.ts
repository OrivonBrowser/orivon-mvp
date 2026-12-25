import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_CONVERSATIONS, MAX_WORDED_STEPS, NO_FAILURES, NO_TASKS, hasRoom, withTask } from '../bounds.js'
import type { StoredConversation, StoredTask } from '../bounds.js'
import { LATE_NOTICE, NOT_KEPT_NOTICE, NOT_KEPT_WORDS, NO_TASK_NOTICE, createAgentHost, droppedNotice, tasksDroppedNotice } from '../host-core.js'
import type { AgentHost } from '../host-core.js'
import type { HostMessage } from '../protocol.js'
import { openConversationStore } from '../store.js'
import type { ConversationStore } from '../store.js'
import { openModel, settled } from './fake-model.js'
import type { FakeModel } from './fake-model.js'
import { fakeTool } from './fake-stream.js'
import { LONG_TASK_STEPS, worstTask } from './records.js'

const textsOf = (model: FakeModel, request: number): Array<string | undefined> =>
  model.requests[request]?.input.map((message) => { const part = message.parts[0]; return part?.type === 'text' ? part.text : undefined }) ?? []

describe('the hidden page of the built-in agent', () => {
  let store: ConversationStore
  let posted: HostMessage[]
  let model: FakeModel
  let granted: boolean
  let host: AgentHost
  let clock: number
  let ids: number
  let page: ReturnType<typeof fakeTool>
  const kinds = (): string[] => posted.map((message) => message.type)
  const taskOf = async (id = 'id1'): Promise<StoredTask | undefined> => (await store.get(id))?.tasks?.at(-1)

  beforeEach(async () => {
    store = await openConversationStore(new IDBFactory())
    posted = []
    model = openModel()
    granted = true
    clock = 1000
    ids = 0
    page = fakeTool('read_page', 'The page says welcome.')
    host = createAgentHost({ store, model: async () => granted ? model.handle : null, post: (message) => { posted.push(message) }, now: () => ++clock, newId: () => `id${String(++ids)}`, tools: () => [page.tool] })
  })

  it('answers hello with its state, the mode it is in (Manual when the page gives none) and the conversations it keeps', async () => {
    await host.handle({ type: 'hello' })
    expect(posted).toEqual([{ type: 'ready', busy: null }, { type: 'mode', mode: 'manual' }, { type: 'list', conversations: [], usage: { conversations: 0, bytes: 0, tasks: { ...NO_TASKS, failures: NO_FAILURES } } }])
  })

  it('keeps the message, asks the model once with the conversation, streams the answer and keeps it', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'What is a bundle?' })
    await settled()
    expect(model.requests).toHaveLength(1)
    expect(model.requests[0]?.input).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'What is a bundle?' }] }])
    expect(model.requests[0]?.conversationId).toBe('id1')
    model.push({ type: 'text', text: 'A set ' })
    model.push({ type: 'text', text: 'of files.' })
    model.finish({ stopReason: 'end' })
    await sending
    expect(posted.filter((message) => message.type === 'delta').map((message) => message.type === 'delta' ? message.text : '')).toEqual(['A set ', 'of files.'])
    expect(kinds().at(-2)).toBe('done')
    expect(await store.get('id1')).toMatchObject({ title: 'What is a bundle?', messages: [{ role: 'user', text: 'What is a bundle?' }, { role: 'assistant', text: 'A set of files.' }] })
  })

  it('marks the conversation a panel asked for as that panel\'s, and no later change to it', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'hi', panel: 'p1' })
    await settled()
    model.finish({ stopReason: 'end' })
    await sending
    const shown = posted.flatMap((message) => message.type === 'conversation' ? [message.for] : [])
    expect(shown[0]).toBe('p1')
    expect(shown.length).toBeGreaterThan(1)
    expect(shown.slice(1).every((each) => each === undefined)).toBe(true)
    posted = []
    await host.handle({ type: 'open', id: 'id1', panel: 'p2' })
    expect(posted).toMatchObject([{ type: 'conversation', for: 'p2' }])
  })

  it('sends the earlier messages with the next question of the same conversation', async () => {
    const first = host.handle({ type: 'send', id: null, text: 'one' })
    await settled()
    model.push({ type: 'text', text: 'answer' })
    model.finish({ stopReason: 'end' })
    await first
    const second = host.handle({ type: 'send', id: 'id1', text: 'two' })
    await settled()
    expect(textsOf(model, 1)).toEqual(['one', 'answer', 'two'])
    model.finish({ stopReason: 'end' })
    await second
  })

  it('says a message could not be kept, to the panel that sent it, and takes the next one', async () => {
    const save = store.save.bind(store)
    store.save = async () => { throw new Error('QuotaExceededError') }
    await host.handle({ type: 'send', id: null, text: 'hi', panel: 'p1' })
    expect(posted.at(-1)).toEqual({ type: 'failed', id: 'id1', code: 'unavailable', message: NOT_KEPT_WORDS, for: 'p1' })
    store.save = save
    const sending = host.handle({ type: 'send', id: null, text: 'again' })
    await settled()
    model.finish({ stopReason: 'end' })
    await sending
    expect(posted.at(-2)).toMatchObject({ type: 'done' })
  })

  it('shows an answer it cannot keep, and says it was not kept', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'hi' })
    await settled()
    store.save = async () => { throw new Error('QuotaExceededError') }
    model.push({ type: 'text', text: 'the answer' })
    model.finish({ stopReason: 'end' })
    await sending
    const shown = posted.flatMap((message) => message.type === 'conversation' ? [message.conversation] : []).at(-1)
    expect(shown?.messages.at(-1)).toMatchObject({ role: 'assistant', text: 'the answer' })
    expect(posted).toContainEqual({ type: 'notice', text: NOT_KEPT_NOTICE })
  })

  it('tells every panel which conversation has the task as soon as it starts', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'hi' })
    expect(posted[0]).toEqual({ type: 'busy', id: 'id1' })
    await settled()
    model.finish({ stopReason: 'end' })
    await sending
  })

  it('ends the stream on Stop, keeps the words so far marked cut, and answers done as cancelled', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'long answer please' })
    await settled()
    model.push({ type: 'text', text: 'Once upon' })
    await settled()
    await host.handle({ type: 'stop' })
    await sending
    expect(model.cancelled()).toBe(1)
    expect(posted.find((message) => message.type === 'done')).toEqual({ type: 'done', id: 'id1', stopReason: 'cancelled' })
    expect((await store.get('id1'))?.messages.at(-1)).toEqual({ role: 'assistant', text: 'Once upon', cut: true })
  })

  it('refuses a second message while one is being answered', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'first' })
    await settled()
    await host.handle({ type: 'send', id: null, text: 'second' })
    expect(posted.find((message) => message.type === 'failed')).toMatchObject({ code: 'busy' })
    model.finish({ stopReason: 'end' })
    await sending
    expect(model.requests).toHaveLength(1)
  })

  it('tells the person when the model is not allowed, and keeps what they wrote, with no task', async () => {
    granted = false
    await host.handle({ type: 'send', id: null, text: 'hello' })
    expect(posted.find((message) => message.type === 'failed')).toMatchObject({ id: 'id1', code: 'no-model' })
    expect(model.requests).toHaveLength(0)
    expect((await store.get('id1'))?.messages).toEqual([{ role: 'user', text: 'hello' }])
    expect((await store.get('id1'))?.tasks).toBeUndefined()
  })

  it('keeps the words that came before a provider failure and says why it ended', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'hello' })
    await settled()
    model.push({ type: 'text', text: 'Half' })
    await settled()
    model.fail(Object.assign(new Error('x'), { code: 'timeout' }))
    await sending
    expect(posted.find((message) => message.type === 'failed')).toMatchObject({ code: 'provider', message: expect.stringContaining('too long') })
    expect((await store.get('id1'))?.messages.at(-1)).toEqual({ role: 'assistant', text: 'Half', cut: true })
    expect(await taskOf()).toMatchObject({ state: 'failed', error: 'timeout' })
  })

  it('tells the budget being spent from every other limit, in the failed message and in the task it keeps', async () => {
    const ended = async (error: Error): Promise<{ message: unknown, task: unknown }> => {
      posted.length = 0
      const sending = host.handle({ type: 'send', id: null, text: 'hello' })
      await settled()
      model.fail(error)
      await sending
      return { message: posted.find((each) => each.type === 'failed'), task: await taskOf() }
    }
    const spent = await ended(Object.assign(new Error('the daily budget for this is spent'), { code: 'limit', platformCode: 'budget' }))
    expect(spent.message).toMatchObject({ code: 'provider', message: 'The daily limit you set for the agent\'s use of your AI model is used up. You can change it in the agent\'s entry under Integrations, on orivon://integrations.' })
    expect(spent.task).toMatchObject({ state: 'failed', error: 'budget' })
  })

  it('says the browser held calls back, and not the budget, for a limit that is not the budget', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'hello' })
    await settled()
    model.fail(Object.assign(new Error('too many calls'), { code: 'limit' }))
    await sending
    const failed = posted.find((message) => message.type === 'failed')
    expect(failed).toMatchObject({ code: 'provider', message: expect.stringContaining('held back') })
    expect(JSON.stringify(failed)).not.toContain('budget')
    expect(await taskOf()).toMatchObject({ state: 'failed', error: 'limit' })
  })

  it('opens a conversation, and says it is gone when it is', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'hello' })
    await settled()
    model.finish({ stopReason: 'end' })
    await sending
    posted.length = 0
    await host.handle({ type: 'open', id: 'id1' })
    expect(posted[0]).toMatchObject({ type: 'conversation', streaming: '' })
    await host.handle({ type: 'open', id: 'nope' })
    expect(posted[1]).toMatchObject({ type: 'failed', code: 'unavailable' })
  })

  it('deletes a conversation, also while it is being answered, and writes nothing back', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'hello' })
    await settled()
    model.push({ type: 'text', text: 'Some' })
    await settled()
    await host.handle({ type: 'remove', id: 'id1' })
    await sending
    await settled()
    expect(await store.get('id1')).toBeUndefined()
    expect((await store.usage()).conversations).toBe(0)
  })

  it('tells the person when it deleted the oldest conversations to stay within its cap', async () => {
    for (let index = 0; index < MAX_CONVERSATIONS; index++) await store.save({ id: `old${String(index)}`, title: 't', createdAt: index, updatedAt: index, messages: [{ role: 'user', text: 'x' }] })
    const sending = host.handle({ type: 'send', id: null, text: 'one more' })
    await settled()
    model.finish({ stopReason: 'end' })
    await sending
    expect(posted).toContainEqual({ type: 'notice', text: droppedNotice(1) })
    expect(droppedNotice(1)).toContain('40 conversations')
    expect((await store.usage()).conversations).toBe(MAX_CONVERSATIONS)
  })

  it('stops a conversation that has no room left from taking more', async () => {
    await store.save({ id: 'full', title: 't', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', text: 'x'.repeat(300 * 1024) }] })
    await host.handle({ type: 'send', id: 'full', text: 'more' })
    expect(posted.find((message) => message.type === 'failed')).toMatchObject({ code: 'full' })
    expect(model.requests).toHaveLength(0)
  })

  it('takes a message into a conversation that its task records fill, by shortening the older ones and removing the oldest, and says so', async () => {
    const filled = [worstTask('t1', 1), worstTask('t2', 2), worstTask('t3', 3), worstTask('t4', 4)].reduce(withTask, { id: 'full', title: 't', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', text: 'build it' }, { role: 'assistant', text: 'Built.' }] } satisfies StoredConversation)
    await store.save(filled)
    expect(hasRoom(filled)).toBe(false)
    const sending = host.handle({ type: 'send', id: 'full', text: 'and again' })
    await settled()
    expect(posted.find((message) => message.type === 'failed')).toBeUndefined()
    expect(model.requests).toHaveLength(1)
    expect(posted).toContainEqual({ type: 'notice', text: tasksDroppedNotice(2) })
    model.finish({ stopReason: 'end' })
    await sending
    const kept = await store.get('full')
    expect(kept?.messages.map((message) => message.text)).toEqual(['build it', 'Built.', 'and again'])
    expect(kept?.tasks?.map((each) => each.id)).toEqual(['t3', 't4', 'id1'])
    expect(kept?.tasks?.[0]?.compacted).toBe(100)
    expect(tasksDroppedNotice(1)).toContain('1 of the oldest task record was removed')
  })
})

describe('a task of the built-in agent, as the page keeps and relays it', () => {
  let store: ConversationStore
  let posted: HostMessage[]
  let model: FakeModel
  let host: AgentHost
  let clock: number
  let ids: number
  let page: ReturnType<typeof fakeTool>
  const taskOf = async (): Promise<StoredTask | undefined> => (await store.get('id1'))?.tasks?.at(-1)
  const call = (id: string): unknown => ({ type: 'toolCall', id, name: 'read_page', arguments: '{}' })
  const usage = { inputTokens: 10, outputTokens: 5 }
  /** One model step that asks for the tool, and the wait for the loop to ask again. */
  async function toolStep (id: string): Promise<void> {
    model.push(call(id))
    model.finish({ stopReason: 'tool', usage })
    await settled()
  }

  beforeEach(async () => {
    store = await openConversationStore(new IDBFactory())
    posted = []
    model = openModel()
    clock = 1000
    ids = 0
    page = fakeTool('read_page', 'The page says welcome.')
    host = createAgentHost({ store, model: async () => model.handle, post: (message) => { posted.push(message) }, now: () => ++clock, newId: () => `id${String(++ids)}`, tools: () => [page.tool] })
  })

  it('shows each step as it is taken, and keeps the whole task with the conversation', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'read the page twice' })
    await settled()
    expect(await taskOf()).toMatchObject({ id: 'id2', state: 'running', steps: [] })
    await toolStep('c1')
    expect((await taskOf())?.steps).toMatchObject([{ kind: 'model', calls: [{ id: 'c1', name: 'read_page', outcome: 'ok', summary: 'The page says welcome.' }] }])
    await toolStep('c2')
    model.push({ type: 'text', text: 'It says welcome.' })
    model.finish({ stopReason: 'end', usage })
    await sending
    const task = await taskOf()
    expect(task).toMatchObject({ state: 'done', tokens: 45 })
    expect(task?.steps).toHaveLength(3)
    expect((await store.get('id1'))?.messages.at(-1)).toEqual({ role: 'assistant', text: 'It says welcome.' })
    const done = posted.findIndex((message) => message.type === 'done')
    expect(posted[done]).toEqual({ type: 'done', id: 'id1', stopReason: 'end' })
    expect(posted[done + 1]?.type).toBe('list')
  })

  it('posts the conversation with its task at each step, so the panel can draw them', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await toolStep('c1')
    const seen = posted.flatMap((message) => message.type === 'conversation' ? [message.conversation.tasks?.at(-1)?.steps.length ?? -1] : [])
    expect(seen).toContain(1)
    model.finish({ stopReason: 'end', usage })
    await sending
  })

  it('counts the tasks by how they ended in the usage it reports', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    model.finish({ stopReason: 'end', usage })
    await sending
    const list = posted.filter((message) => message.type === 'list').at(-1)
    expect(list?.type === 'list' ? list.usage.tasks : null).toMatchObject({ done: 1, running: 0, steps: 1, tokens: 15 })
  })

  it('does not end a task at any number of steps: it runs on to the model\'s answer, with every step in its record and the words of the newest ones', async () => {
    const steps = LONG_TASK_STEPS + 20
    const sending = host.handle({ type: 'send', id: null, text: 'keep going' })
    await settled()
    for (let step = 0; step < steps; step++) await toolStep(`c${String(step)}`)
    model.push({ type: 'text', text: 'All of it is done.' })
    model.finish({ stopReason: 'end', usage })
    await sending
    expect(model.requests).toHaveLength(steps + 1)
    expect(await taskOf()).toMatchObject({ state: 'done', compacted: steps + 1 - MAX_WORDED_STEPS })
    expect((await taskOf())?.steps).toHaveLength(steps + 1)
    expect(posted.find((message) => message.type === 'done')).toMatchObject({ id: 'id1', stopReason: expect.not.stringMatching(/limit/) })
    expect((await store.get('id1'))?.messages.at(-1)).toMatchObject({ role: 'assistant', text: 'All of it is done.' })
  }, 60_000)

  it('pauses after the step under way, starts none, and goes on at Resume', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await host.handle({ type: 'pause' })
    expect(await taskOf()).toMatchObject({ state: 'paused' })
    await toolStep('c1')
    expect(model.requests).toHaveLength(1)
    expect((await taskOf())?.steps).toHaveLength(1)
    await host.handle({ type: 'resume' })
    await settled()
    expect(model.requests).toHaveLength(2)
    expect(await taskOf()).toMatchObject({ state: 'running' })
    model.finish({ stopReason: 'end', usage })
    await sending
    expect(await taskOf()).toMatchObject({ state: 'done' })
  })

  it('ends a paused task on Stop, keeping what was done', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await host.handle({ type: 'pause' })
    await toolStep('c1')
    await host.handle({ type: 'stop' })
    await sending
    expect(model.requests).toHaveLength(1)
    expect(await taskOf()).toMatchObject({ state: 'stopped' })
    expect((await taskOf())?.steps).toHaveLength(1)
    expect((await store.get('id1'))?.messages).toEqual([{ role: 'user', text: 'go' }])
  })

  it('adds the words of a steer to the next request as the person\'s, and records when it was read', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await host.handle({ type: 'steer', text: 'use the second page' })
    await toolStep('c1')
    const input = model.requests[1]?.input ?? []
    expect(input.at(-1)).toEqual({ role: 'user', parts: [{ type: 'text', text: 'use the second page' }] })
    expect(input.at(-2)).toMatchObject({ role: 'tool' })
    model.finish({ stopReason: 'end', usage })
    await sending
    expect((await taskOf())?.steps.map((step) => step.kind)).toEqual(['model', 'steer', 'model'])
  })

  it('says there is no task when words to steer come while none runs', async () => {
    await host.handle({ type: 'steer', text: 'hello?' })
    expect(posted).toEqual([{ type: 'notice', text: NO_TASK_NOTICE }])
  })

  it('starts another step for words that come while the last one is written, so they are answered', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await host.handle({ type: 'steer', text: 'and in French' })
    model.push({ type: 'text', text: 'Done.' })
    model.finish({ stopReason: 'end', usage })
    await settled()
    expect(model.requests).toHaveLength(2)
    expect(textsOf(model, 1).at(-1)).toBe('and in French')
    model.push({ type: 'text', text: 'Fini.' })
    model.finish({ stopReason: 'end', usage })
    await sending
    expect(posted).not.toContainEqual({ type: 'notice', text: LATE_NOTICE })
  })

  it('tells the person when the task ended before it read their last words', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await host.handle({ type: 'steer', text: 'too late' })
    await host.handle({ type: 'stop' })
    await sending
    expect(posted).toContainEqual({ type: 'notice', text: LATE_NOTICE })
    expect((await taskOf())?.steps.filter((step) => step.kind === 'steer')).toEqual([])
  })

  it('ends at once when Stop comes before the task has started', async () => {
    let release: (value: typeof model.handle) => void = () => {}
    const slow = new Promise<typeof model.handle>((resolve) => { release = resolve })
    const waiting = createAgentHost({ store, model: async () => await slow, post: (message) => { posted.push(message) }, now: () => ++clock, newId: () => `id${String(++ids)}`, tools: () => [] })
    const sending = waiting.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await waiting.handle({ type: 'stop' })
    release(model.handle)
    await sending
    expect(await taskOf()).toMatchObject({ state: 'stopped' })
    expect(posted.find((message) => message.type === 'done')).toMatchObject({ stopReason: 'cancelled' })
  })

  it('answers open with the conversation as it stands while a task runs', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await toolStep('c1')
    model.push({ type: 'text', text: 'Reading' })
    await settled()
    posted.length = 0
    await host.handle({ type: 'open', id: 'id1' })
    const opened = posted[0]
    expect(opened?.type === 'conversation' ? [opened.conversation.tasks?.at(-1)?.state, opened.streaming] : null).toEqual(['running', 'Reading'])
    model.finish({ stopReason: 'end', usage })
    await sending
  })

  it('writes nothing back when the conversation is deleted while its task runs', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    await toolStep('c1')
    await host.handle({ type: 'remove', id: 'id1' })
    await sending
    await settled()
    expect(await store.get('id1')).toBeUndefined()
    expect(posted.filter((message) => message.type === 'done')).toEqual([])
  })

  it('ends a task as stopped, not failed, when the browser withdraws the call', async () => {
    const sending = host.handle({ type: 'send', id: null, text: 'go' })
    await settled()
    model.fail(Object.assign(new Error('closed'), { code: 'closed' }))
    await sending
    expect(await taskOf()).toMatchObject({ state: 'stopped' })
    expect(posted.find((message) => message.type === 'failed')).toBeUndefined()
  })
})
