import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_CONVERSATIONS } from '../bounds.js'
import { createAgentHost, droppedNotice } from '../host-core.js'
import type { AgentHost, ModelHandle } from '../host-core.js'
import type { ModelRequest, ModelStream } from '../answer.js'
import type { HostMessage } from '../protocol.js'
import { openConversationStore } from '../store.js'
import type { ConversationStore } from '../store.js'

/** A model whose stream gives what the test pushes, and ends when the test says or when the stream is cancelled. */
function openModel () {
  const requests: ModelRequest[] = []
  let push: (item: unknown) => void = () => {}
  let finish: (final: unknown) => void = () => {}
  let fail: (error: Error) => void = () => {}
  let cancelled = 0
  const handle: ModelHandle = {
    respond: (request) => {
      requests.push(request)
      const queue: unknown[] = []
      let wake: (() => void) | undefined
      let ended = false
      let error: Error | undefined
      const settle = (): void => { const w = wake; wake = undefined; w?.() }
      let resolveResult: (value: unknown) => void = () => {}
      let rejectResult: (error: Error) => void = () => {}
      const result = new Promise<unknown>((resolve, reject) => { resolveResult = resolve; rejectResult = reject })
      result.catch(() => {})
      push = (item) => { queue.push(item); settle() }
      finish = (final) => { ended = true; resolveResult(final); settle() }
      fail = (cause) => { error = cause; rejectResult(cause); settle() }
      const stream: ModelStream = {
        result,
        cancel: () => { cancelled++; ended = true; rejectResult(Object.assign(new Error('closed'), { code: 'closed' })); settle() },
        async * [Symbol.asyncIterator] () {
          for (;;) {
            if (queue.length > 0) { yield queue.shift(); continue }
            if (error !== undefined) throw error
            if (ended) return
            await new Promise<void>((resolve) => { wake = resolve })
          }
        }
      }
      return stream
    }
  }
  return { handle, requests, push: (item: unknown) => { push(item) }, finish: (final: unknown) => { finish(final) }, fail: (error: Error) => { fail(error) }, cancelled: () => cancelled }
}

async function settled (): Promise<void> { for (let turn = 0; turn < 30; turn++) await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('the hidden page of the built-in agent', () => {
  let store: ConversationStore
  let posted: HostMessage[]
  let model: ReturnType<typeof openModel>
  let granted: boolean
  let host: AgentHost
  let clock: number
  let ids: number
  const kinds = (): string[] => posted.map((message) => message.type)

  beforeEach(async () => {
    store = await openConversationStore(new IDBFactory())
    posted = []
    model = openModel()
    granted = true
    clock = 1000
    ids = 0
    host = createAgentHost({ store, model: async () => granted ? model.handle : null, post: (message) => { posted.push(message) }, now: () => ++clock, newId: () => `id${String(++ids)}` })
  })

  it('answers hello with its state and the conversations it keeps', async () => {
    await host.handle({ type: 'hello' })
    expect(posted).toEqual([{ type: 'ready', busy: null }, { type: 'list', conversations: [], usage: { conversations: 0, bytes: 0 } }])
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

  it('sends the earlier messages with the next question of the same conversation', async () => {
    const first = host.handle({ type: 'send', id: null, text: 'one' })
    await settled()
    model.push({ type: 'text', text: 'answer' })
    model.finish({ stopReason: 'end' })
    await first
    const second = host.handle({ type: 'send', id: 'id1', text: 'two' })
    await settled()
    expect(model.requests[1]?.input.map((message) => message.parts[0]?.text)).toEqual(['one', 'answer', 'two'])
    model.finish({ stopReason: 'end' })
    await second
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

  it('tells the person when the model is not allowed, and keeps what they wrote', async () => {
    granted = false
    await host.handle({ type: 'send', id: null, text: 'hello' })
    expect(posted.find((message) => message.type === 'failed')).toMatchObject({ id: 'id1', code: 'no-model' })
    expect(model.requests).toHaveLength(0)
    expect((await store.get('id1'))?.messages).toEqual([{ role: 'user', text: 'hello' }])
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
})
