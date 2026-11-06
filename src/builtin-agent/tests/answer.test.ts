import { describe, expect, it } from 'vitest'
import { INSTRUCTIONS, MAX_CONTEXT_MESSAGES, describeFailure, readAnswer, requestOf } from '../answer.js'
import type { ModelStream } from '../answer.js'
import { MAX_ANSWER_CHARS, MAX_OUTPUT_TOKENS } from '../bounds.js'

/** A stream that gives `items`, then settles `result` as `final` or fails with `error`. */
function streamOf (items: readonly unknown[], final: unknown = { stopReason: 'end' }, error?: unknown): ModelStream & { cancelled: number } {
  const stream = {
    cancelled: 0,
    result: error === undefined ? Promise.resolve(final) : Promise.reject(error as Error),
    cancel () { stream.cancelled++ },
    async * [Symbol.asyncIterator] () {
      for (const item of items) yield item
      if (error !== undefined) throw error
    }
  }
  stream.result.catch(() => {})
  return stream
}

describe('the one request the built-in agent makes', () => {
  it('asks for a text answer of bounded length, with the conversation as it stands and no tools', () => {
    const request = requestOf([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }], 'abc')
    expect(request).toEqual({
      instructions: INSTRUCTIONS,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      conversationId: 'abc',
      input: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }, { role: 'assistant', parts: [{ type: 'text', text: 'hello' }] }]
    })
    expect('tools' in request).toBe(false)
  })

  it('carries only the newest messages of a long conversation', () => {
    const messages = Array.from({ length: MAX_CONTEXT_MESSAGES + 5 }, (_, index) => ({ role: 'user' as const, text: String(index) }))
    const request = requestOf(messages, 'abc')
    expect(request.input).toHaveLength(MAX_CONTEXT_MESSAGES)
    expect(request.input[0]?.parts[0]?.text).toBe('5')
  })
})

describe('reading the answer', () => {
  it('hands each piece of text over as it comes and reports an answer that ended', async () => {
    const pieces: string[] = []
    const answered = await readAnswer(streamOf([{ type: 'text', text: 'Hel' }, { type: 'usage', usage: {} }, { type: 'text', text: 'lo' }]), (piece) => pieces.push(piece), () => false)
    expect(pieces).toEqual(['Hel', 'lo'])
    expect(answered).toEqual({ text: 'Hello', stopReason: 'end', cut: false })
  })

  it('marks an answer the model ended short as cut', async () => {
    const answered = await readAnswer(streamOf([{ type: 'text', text: 'Hi' }], { stopReason: 'length' }), () => {}, () => false)
    expect(answered).toEqual({ text: 'Hi', stopReason: 'length', cut: true })
  })

  it('cuts an answer that runs past the cap and withdraws the stream', async () => {
    const stream = streamOf([{ type: 'text', text: 'x'.repeat(MAX_ANSWER_CHARS) }, { type: 'text', text: 'never read' }])
    const answered = await readAnswer(stream, () => {}, () => false)
    expect(answered.text).toHaveLength(MAX_ANSWER_CHARS)
    expect(answered).toMatchObject({ stopReason: 'length', cut: true })
    expect(stream.cancelled).toBe(1)
  })

  it('reports Stop as a cancelled, cut answer with the words so far', async () => {
    const answered = await readAnswer(streamOf([{ type: 'text', text: 'Part' }], undefined, Object.assign(new Error('closed'), { code: 'closed' })), () => {}, () => true)
    expect(answered).toEqual({ text: 'Part', stopReason: 'cancelled', cut: true })
  })

  it('reports the code of the error that ended a stream, with the words so far', async () => {
    const answered = await readAnswer(streamOf([{ type: 'text', text: 'Part' }], undefined, Object.assign(new Error('x'), { code: 'timeout' })), () => {}, () => false)
    expect(answered).toEqual({ text: 'Part', stopReason: 'failed', cut: true, error: 'timeout' })
  })

  it('says in words why a model did not answer', () => {
    expect(describeFailure('denied')).toContain('not allowed')
    expect(describeFailure('limit')).toContain('budget')
    expect(describeFailure('timeout')).toContain('too long')
    expect(describeFailure('anything')).toContain('did not answer')
  })
})
