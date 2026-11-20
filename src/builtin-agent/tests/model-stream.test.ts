import { describe, expect, it } from 'vitest'
import type { AssistantMessage, AssistantMessageEvent, Message, TranscriptContext } from '@earendil-works/pi-ai'
import { INSTRUCTIONS } from '../answer.js'
import { MAX_ANSWER_CHARS, MAX_OUTPUT_TOKENS, MAX_STEP_THINKING_CHARS } from '../bounds.js'
import { MAX_CALLS_PER_STEP } from '../budget.js'
import { AGENT_MODEL, codeOf, respondStreamFn } from '../model-stream.js'
import { openModel, settled } from './fake-model.js'

const transcript = (): TranscriptContext => ({ messages: [{ role: 'system', content: INSTRUCTIONS, timestamp: 0 }, { role: 'user', content: 'go', timestamp: 1 }] satisfies Message[] }) as unknown as TranscriptContext

/** Starts one step and gathers the events and the final message as they come. */
function begin (model: ReturnType<typeof openModel>, signal?: AbortSignal, limit = MAX_OUTPUT_TOKENS) {
  const stream = respondStreamFn({ model: model.handle, conversationId: 'conv', outputLimit: () => limit })
  const events: AssistantMessageEvent[] = []
  const started = Promise.resolve(stream(AGENT_MODEL, transcript(), signal === undefined ? undefined : { signal })).then(async (each) => {
    for await (const event of each) events.push(event)
    return await each.result()
  })
  return { events, final: started as Promise<AssistantMessage> }
}
const kinds = (events: readonly AssistantMessageEvent[]): string[] => events.map((event) => event.type)

describe('the pictures of a result in the request of a step', () => {
  const withPicture = (): TranscriptContext => ({
    messages: [
      { role: 'system', content: INSTRUCTIONS, timestamp: 0 }, { role: 'user', content: 'go', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'toolCall', id: 'c', name: 'check_site', arguments: {} }], api: AGENT_MODEL.api, provider: AGENT_MODEL.provider, model: AGENT_MODEL.id, stopReason: 'toolUse', timestamp: 2, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } },
      { role: 'toolResult', toolCallId: 'c', toolName: 'check_site', isError: false, timestamp: 3, content: [{ type: 'text', text: 'report' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }] }
    ] satisfies Message[]
  }) as unknown as TranscriptContext

  it('go in the request when the model reads pictures, and only then', async () => {
    for (const images of [true, false, undefined]) {
      const model = openModel()
      const stream = respondStreamFn({ model: model.handle, conversationId: 'conv', outputLimit: () => 100, ...(images === undefined ? {} : { images }) })
      const started = Promise.resolve(stream(AGENT_MODEL, withPicture(), undefined)).then(async (each) => { for await (const event of each) void event })
      await settled()
      const parts = model.requests[0]?.input.at(-1)?.parts ?? []
      expect(parts.map((part) => part.type), `images: ${String(images)}`).toEqual(images === true ? ['text', 'image'] : ['text'])
      model.finish({ stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 } })
      await started
    }
  })
})

describe('the reasoning of a step', () => {
  it('becomes thinking content as it is given, one block for each run, between the words and the calls it came between', async () => {
    const model = openModel()
    const { events, final } = begin(model)
    await settled()
    model.push({ type: 'reasoning', text: 'Let me ' })
    model.push({ type: 'reasoning', text: 'look.' })
    model.push({ type: 'text', text: 'Hel' })
    model.push({ type: 'text', text: 'lo' })
    model.push({ type: 'reasoning', text: 'Now a call.' })
    model.push({ type: 'toolCall', id: 'call-1', name: 'read_page', arguments: '{}' })
    model.finish({ stopReason: 'tool', usage: { inputTokens: 40, outputTokens: 6 } })
    const message = await final
    expect(kinds(events)).toEqual([
      'start', 'thinking_start', 'thinking_delta', 'thinking_delta', 'thinking_end', 'text_start', 'text_delta', 'text_delta', 'text_end',
      'thinking_start', 'thinking_delta', 'thinking_end', 'toolcall_start', 'toolcall_delta', 'toolcall_end', 'done'
    ])
    expect(message.content).toEqual([
      { type: 'thinking', thinking: 'Let me look.' }, { type: 'text', text: 'Hello' }, { type: 'thinking', thinking: 'Now a call.' }, { type: 'toolCall', id: 'call-1', name: 'read_page', arguments: {} }
    ])
    expect(events.filter((event) => event.type === 'thinking_delta').map((event) => event.type === 'thinking_delta' ? event.delta : '')).toEqual(['Let me ', 'look.', 'Now a call.'])
    expect(events.find((event) => event.type === 'thinking_end')).toMatchObject({ contentIndex: 0, content: 'Let me look.' })
  })

  it('is closed before a call that follows it, and when the step ends on it', async () => {
    const model = openModel()
    const { events, final } = begin(model)
    await settled()
    model.push({ type: 'reasoning', text: 'Only thinking.' })
    model.finish({ stopReason: 'end' })
    const message = await final
    expect(kinds(events)).toEqual(['start', 'thinking_start', 'thinking_delta', 'thinking_end', 'done'])
    expect(message.content).toEqual([{ type: 'thinking', thinking: 'Only thinking.' }])
  })

  it('starts nothing when it is only blank before it begins', async () => {
    const model = openModel()
    const { events, final } = begin(model)
    await settled()
    model.push({ type: 'reasoning', text: ' \n' })
    model.push({ type: 'text', text: 'Hi' })
    model.finish({ stopReason: 'end' })
    const message = await final
    expect(kinds(events)).toEqual(['start', 'text_start', 'text_delta', 'text_end', 'done'])
    expect(message.content).toEqual([{ type: 'text', text: 'Hi' }])
  })

  it('with no text, as an answer that does not share it gives, is one block with no words for the step, however many such items come', async () => {
    const model = openModel()
    const { events, final } = begin(model)
    await settled()
    model.push({ type: 'reasoning', text: '' })
    model.push({ type: 'reasoning', text: ' \n' })
    model.push({ type: 'text', text: 'Hi' })
    model.push({ type: 'reasoning', text: '' })
    model.finish({ stopReason: 'end' })
    const message = await final
    expect(kinds(events)).toEqual(['start', 'thinking_start', 'thinking_end', 'text_start', 'text_delta', 'text_end', 'done'])
    expect(message.content).toEqual([{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Hi' }])
  })

  it('with no text adds nothing to a step that gave words of its reasoning', async () => {
    const model = openModel()
    const { events, final } = begin(model)
    await settled()
    model.push({ type: 'reasoning', text: 'Let me look.' })
    model.push({ type: 'reasoning', text: '' })
    model.push({ type: 'text', text: 'Hi' })
    model.finish({ stopReason: 'end' })
    const message = await final
    expect(kinds(events)).toEqual(['start', 'thinking_start', 'thinking_delta', 'thinking_end', 'text_start', 'text_delta', 'text_end', 'done'])
    expect(message.content).toEqual([{ type: 'thinking', thinking: 'Let me look.' }, { type: 'text', text: 'Hi' }])
  })

  it('with no text comes before a call as one block, and the step still ends as a call', async () => {
    const model = openModel()
    const { final } = begin(model)
    await settled()
    model.push({ type: 'reasoning', text: '' })
    model.push({ type: 'toolCall', id: 'c1', name: 'read_page', arguments: '{}' })
    model.finish({ stopReason: 'tool' })
    const message = await final
    expect(message.content.map((block) => block.type)).toEqual(['thinking', 'toolCall'])
    expect(message.stopReason).toBe('toolUse')
  })

  it('keeps its start up to the bound and ignores the rest, and the step goes on to its words', async () => {
    const model = openModel()
    const { final } = begin(model)
    await settled()
    model.push({ type: 'reasoning', text: 'a'.repeat(MAX_STEP_THINKING_CHARS - 5) })
    model.push({ type: 'reasoning', text: 'bbbbbbbbbb' })
    model.push({ type: 'reasoning', text: 'never kept' })
    model.push({ type: 'text', text: 'The answer.' })
    model.push({ type: 'reasoning', text: 'Nor this, after the words.' })
    model.finish({ stopReason: 'end' })
    const message = await final
    expect(message.content).toEqual([{ type: 'thinking', thinking: `${'a'.repeat(MAX_STEP_THINKING_CHARS - 5)}bbbbb` }, { type: 'text', text: 'The answer.' }])
    expect(message.stopReason).toBe('stop')
  })

  it('is no part of the words: the cap on the answer counts the words alone, and cuts them with the reasoning already closed', async () => {
    const model = openModel()
    const { events, final } = begin(model)
    await settled()
    model.push({ type: 'reasoning', text: 'x'.repeat(MAX_STEP_THINKING_CHARS) })
    model.push({ type: 'text', text: 'w'.repeat(MAX_ANSWER_CHARS + 100) })
    const message = await final
    expect(kinds(events)).toEqual(['start', 'thinking_start', 'thinking_delta', 'thinking_end', 'text_start', 'text_delta', 'text_end', 'done'])
    expect(message.stopReason).toBe('length')
    expect(message.content.map((block) => block.type === 'text' ? block.text.length : block.type)).toEqual(['thinking', MAX_ANSWER_CHARS])
  })
})

describe('a step of the loop, answered by one request of the model code', () => {
  it('asks once with the transcript and the bound it was given, and gives the words as they are written', async () => {
    const model = openModel()
    const { events, final } = begin(model, undefined, 500)
    await settled()
    expect(model.requests).toHaveLength(1)
    expect(model.requests[0]).toMatchObject({ conversationId: 'conv', maxOutputTokens: 500, instructions: INSTRUCTIONS })
    model.push({ type: 'text', text: 'Hel' })
    model.push({ type: 'text', text: 'lo' })
    model.finish({ stopReason: 'end', usage: { inputTokens: 40, outputTokens: 6 } })
    const message = await final
    expect(kinds(events)).toEqual(['start', 'text_start', 'text_delta', 'text_delta', 'text_end', 'done'])
    expect(message.content).toEqual([{ type: 'text', text: 'Hello' }])
    expect(message).toMatchObject({ stopReason: 'stop', rawStopReason: 'end', usage: { input: 40, output: 6, totalTokens: 46 } })
  })

  it('turns a call the model asks for into a tool call, with its arguments read as an object', async () => {
    const model = openModel()
    const { events, final } = begin(model)
    await settled()
    model.push({ type: 'text', text: 'Let me look.' })
    model.push({ type: 'toolCall', id: 'call-1', name: 'read_page', arguments: '{"url":"a"}' })
    model.finish({ stopReason: 'tool', usage: { inputTokens: 10, outputTokens: 5 } })
    const message = await final
    expect(kinds(events)).toEqual(['start', 'text_start', 'text_delta', 'text_end', 'toolcall_start', 'toolcall_delta', 'toolcall_end', 'done'])
    expect(message.content[1]).toEqual({ type: 'toolCall', id: 'call-1', name: 'read_page', arguments: { url: 'a' } })
    expect(message.stopReason).toBe('toolUse')
  })

  it('keeps arguments that are not an object out of the call and says so in the call', async () => {
    const model = openModel()
    const { final } = begin(model)
    await settled()
    model.push({ type: 'toolCall', id: 'a', name: 't', arguments: '[1,2]' })
    model.push({ type: 'toolCall', id: 'b', name: 't', arguments: '{"cut' })
    model.push({ type: 'toolCall', id: 'c', name: 't', arguments: '' })
    model.finish({ stopReason: 'tool' })
    const calls = (await final).content.flatMap((block) => block.type === 'toolCall' ? [block] : [])
    expect(calls.map((call) => call.arguments)).toEqual([{}, {}, {}])
    expect(calls[0]?.argumentsError).toContain('not a JSON object')
    expect(calls[1]?.argumentsError).toContain('{"cut')
    expect(calls[2]?.argumentsError).toBeUndefined()
  })

  it('gives every call an id of its own, makes one up when there is none, and takes no more calls than a step may make', async () => {
    const model = openModel()
    const { final } = begin(model)
    await settled()
    model.push({ type: 'toolCall', id: 'same', name: 't', arguments: '{}' })
    model.push({ type: 'toolCall', id: 'same', name: 't', arguments: '{}' })
    model.push({ type: 'toolCall', name: 't', arguments: '{}' })
    for (let index = 0; index < MAX_CALLS_PER_STEP + 3; index++) model.push({ type: 'toolCall', id: `x${String(index)}`, name: 't', arguments: '{}' })
    model.finish({ stopReason: 'tool' })
    const calls = (await final).content.flatMap((block) => block.type === 'toolCall' ? [block] : [])
    expect(calls).toHaveLength(MAX_CALLS_PER_STEP)
    expect(new Set(calls.map((call) => call.id)).size).toBe(MAX_CALLS_PER_STEP)
    expect(calls[2]?.id).toBe('call-3')
  })

  it('ignores an item it cannot read, and a call with no name', async () => {
    const model = openModel()
    const { final } = begin(model)
    await settled()
    model.push('text')
    model.push({ type: 'text', text: 7 })
    model.push({ type: 'toolCall', id: 'a', arguments: '{}' })
    model.push({ type: 'wat' })
    model.finish({ stopReason: 'end' })
    expect((await final).content).toEqual([])
  })

  it('counts the tokens the final value reports, else the last usage item, else none', async () => {
    const reported = openModel()
    const one = begin(reported)
    await settled()
    reported.push({ type: 'usage', usage: { inputTokens: 5, outputTokens: 1 } })
    reported.finish({ stopReason: 'end', usage: { inputTokens: 9, outputTokens: 3, cachedInputTokens: 4 } })
    expect((await one.final).usage).toMatchObject({ input: 9, output: 3, cacheRead: 4, totalTokens: 12 })

    const items = openModel()
    const two = begin(items)
    await settled()
    items.push({ type: 'usage', usage: { inputTokens: 5, outputTokens: 1 } })
    items.push({ type: 'usage', usage: { inputTokens: 5, outputTokens: 2 } })
    items.finish({ stopReason: 'end' })
    expect((await two.final).usage).toMatchObject({ input: 5, output: 2, totalTokens: 7 })

    const none = openModel()
    const three = begin(none)
    await settled()
    none.finish({ stopReason: 'end' })
    expect((await three.final).usage).toMatchObject({ input: 0, output: 0, totalTokens: 0 })
  })

  it('reads a count that is not a whole non-negative number as none', async () => {
    const model = openModel()
    const { final } = begin(model)
    await settled()
    model.finish({ stopReason: 'end', usage: { inputTokens: -5, outputTokens: Number.NaN } })
    expect((await final).usage).toMatchObject({ input: 0, output: 0 })
  })

  it('cuts an answer that runs past its cap, withdraws the request, and ends the step as cut short', async () => {
    const model = openModel()
    const { events, final } = begin(model)
    await settled()
    model.push({ type: 'text', text: 'x'.repeat(MAX_ANSWER_CHARS) })
    model.push({ type: 'text', text: 'never read' })
    const message = await final
    expect(message.content).toEqual([{ type: 'text', text: 'x'.repeat(MAX_ANSWER_CHARS) }])
    expect(message).toMatchObject({ stopReason: 'length', rawStopReason: 'length' })
    expect(model.cancelled()).toBe(1)
    expect(kinds(events).at(-1)).toBe('done')
  })

  it('ends as length when the model says the output ran out, and as an ordinary stop when it refused', async () => {
    const out = openModel()
    const a = begin(out)
    await settled()
    out.finish({ stopReason: 'length' })
    expect(await a.final).toMatchObject({ stopReason: 'length' })
    const refused = openModel()
    const b = begin(refused)
    await settled()
    refused.finish({ stopReason: 'refused' })
    expect(await b.final).toMatchObject({ stopReason: 'stop', rawStopReason: 'refused' })
  })

  it('withdraws the request when the loop aborts, and ends the step aborted with the words so far', async () => {
    const model = openModel()
    const controller = new AbortController()
    const { events, final } = begin(model, controller.signal)
    await settled()
    model.push({ type: 'text', text: 'Part' })
    await settled()
    controller.abort()
    const message = await final
    expect(model.cancelled()).toBe(1)
    expect(message).toMatchObject({ stopReason: 'aborted', errorMessage: 'cancelled', content: [{ type: 'text', text: 'Part' }] })
    expect(kinds(events).at(-1)).toBe('error')
  })

  it('asks nothing when the loop was already aborted', async () => {
    const model = openModel()
    const controller = new AbortController()
    controller.abort()
    const { final } = begin(model, controller.signal)
    expect(await final).toMatchObject({ stopReason: 'aborted' })
    expect(model.requests).toHaveLength(0)
  })

  it('ends as an error with the code the browser gave, and the words that came before', async () => {
    const model = openModel()
    const { final } = begin(model)
    await settled()
    model.push({ type: 'text', text: 'Half' })
    await settled()
    model.fail(Object.assign(new Error('x'), { code: 'timeout' }))
    expect(await final).toMatchObject({ stopReason: 'error', errorMessage: 'timeout', content: [{ type: 'text', text: 'Half' }] })
  })

  it('ends as an error that says the budget was spent only for the limit whose platformCode is the budget\'s', async () => {
    const ended = async (error: Error): Promise<AssistantMessage> => {
      const model = openModel()
      const { final } = begin(model)
      await settled()
      model.fail(error)
      return await final
    }
    expect(await ended(Object.assign(new Error('x'), { code: 'limit', platformCode: 'budget' }))).toMatchObject({ stopReason: 'error', errorMessage: 'budget' })
    expect(await ended(Object.assign(new Error('x'), { code: 'limit' }))).toMatchObject({ stopReason: 'error', errorMessage: 'limit' })
    expect(await ended(Object.assign(new Error('x'), { code: 'limit', platformCode: 'ENOSPC' }))).toMatchObject({ errorMessage: 'limit' })
  })

  it('ends as aborted when the provider says it cancelled the call', async () => {
    const model = openModel()
    const { final } = begin(model)
    await settled()
    model.finish({ stopReason: 'cancelled' })
    expect(await final).toMatchObject({ stopReason: 'aborted', errorMessage: 'cancelled' })
  })

  it('ends as an error, and does not throw, when asking fails at once', async () => {
    const stream = respondStreamFn({ model: { respond: () => { throw Object.assign(new Error('x'), { code: 'denied' }) } }, conversationId: 'c', outputLimit: () => 10 })
    const events = await stream(AGENT_MODEL, transcript())
    const seen: string[] = []
    for await (const event of events) seen.push(event.type)
    expect(seen).toEqual(['error'])
    expect(await events.result()).toMatchObject({ stopReason: 'error', errorMessage: 'denied' })
  })
})

describe('how the error that ended a call is kept', () => {
  it('keeps the browser\'s code, and `budget` for the limit that is the spent budget alone', () => {
    expect(codeOf({ code: 'limit', platformCode: 'budget' })).toBe('budget')
    expect(codeOf({ code: 'limit' })).toBe('limit')
    expect(codeOf({ code: 'limit', platformCode: 'something else' })).toBe('limit')
    expect(codeOf({ code: 'timeout', platformCode: 'budget' })).toBe('timeout')
    expect(codeOf({ code: 'denied' })).toBe('denied')
  })

  it('keeps nothing a provider or a person could have written in its place', () => {
    for (const value of [null, undefined, 'limit', 7, {}, { code: 7 }, { code: 'budget' }, { code: 'sk-live-secret' }, { code: 'LIMIT' }, { code: 'limit ', platformCode: 'budget' }]) expect(codeOf(value), JSON.stringify(value)).toMatch(/^(unavailable|limit)$/)
    expect(codeOf({ code: 'sk-live-secret' })).toBe('unavailable')
    expect(codeOf({ code: 'budget' })).toBe('unavailable')
  })
})
