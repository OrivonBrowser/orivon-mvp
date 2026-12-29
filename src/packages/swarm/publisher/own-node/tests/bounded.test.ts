import { describe, expect, it } from 'vitest'
import { AnswerTooLarge, cappedAnswer, withinTime } from '../bounded.js'

const streamOf = (parts: Uint8Array[], then?: () => void): ReadableStream<Uint8Array> => new ReadableStream({
  pull (controller) {
    const next = parts.shift()
    if (next === undefined) { then?.(); controller.close() } else controller.enqueue(next)
  }
})

describe('an answer of the node is cut at a size', () => {
  it('passes an answer within it, whole', async () => {
    const answer = cappedAnswer(new Response('{"a":1}'), 100)
    expect(await answer.text()).toBe('{"a":1}')
  })

  it('keeps the status and the headers', () => {
    const answer = cappedAnswer(new Response('x', { status: 201, headers: { 'swarm-feed-index-next': '0a' } }), 100)
    expect(answer.status).toBe(201)
    expect(answer.headers.get('swarm-feed-index-next')).toBe('0a')
  })

  it('refuses at once an answer that says it is larger', () => {
    const response = new Response('x'.repeat(10), { headers: { 'content-length': '5000' } })
    expect(() => cappedAnswer(response, 100)).toThrow(AnswerTooLarge)
  })

  it('ends an answer that says nothing of its size once it has sent more than it may, and not before', async () => {
    let finished = false
    const parts = [new Uint8Array(60), new Uint8Array(60), new Uint8Array(60)]
    const answer = cappedAnswer(new Response(streamOf(parts, () => { finished = true })), 100)
    await expect(answer.arrayBuffer()).rejects.toThrow(AnswerTooLarge)
    expect(finished).toBe(false)
  })

  it('holds an answer of exactly the size', async () => {
    const answer = cappedAnswer(new Response(streamOf([new Uint8Array(50), new Uint8Array(50)])), 100)
    expect((await answer.arrayBuffer()).byteLength).toBe(100)
  })

  it('returns a response with no body as it is', () => {
    const empty = new Response(null, { status: 204 })
    expect(cappedAnswer(empty, 10)).toBe(empty)
  })
})

describe('a request has a time of its own', () => {
  it('ends after the time when the caller named no sooner end', async () => {
    const signal = withinTime(undefined, 10)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(signal.aborted).toBe(true)
  })

  it('ends with the caller\'s signal when that comes first', () => {
    const caller = new AbortController()
    const signal = withinTime(caller.signal, 60_000)
    expect(signal.aborted).toBe(false)
    caller.abort()
    expect(signal.aborted).toBe(true)
  })

  it('ends at the time when the caller\'s signal never does', async () => {
    const signal = withinTime(new AbortController().signal, 10)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(signal.aborted).toBe(true)
  })
})
