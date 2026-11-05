import { describe, expect, it } from 'vitest'
import type { CodeHandle, CodeStream } from '../standards.js'
import { USE_LIMITS } from '../standards.js'

// What a streaming function hands a page: a handle function returns either a promise or a stream, and
// a stream is read by `for await`, settled by `result` and ended by `cancel`. This fails to compile when
// the shape stops allowing one of those.
const streamed: CodeStream<{ readonly text: string }, { readonly tokens: number }> = {
  async * [Symbol.asyncIterator] () { yield { text: 'hello' } },
  result: Promise.resolve({ tokens: 1 }),
  cancel () {}
}
// `code` collides with the function record in an intersection, so a handle is only ever built through a cast.
const handle = { code: 'LLM_0_1', reply: () => streamed, ping: async () => 1 } as unknown as CodeHandle

describe('the bounds of a stream', () => {
  it('hold the values the browser enforces', () => {
    expect(USE_LIMITS.streamIdleMs).toBe(60_000)
    expect(USE_LIMITS.maxStreamMs).toBe(900_000)
    expect(USE_LIMITS.streamItemBytes).toBe(65_536)
    expect(USE_LIMITS.streamTotalBytes).toBe(16 * 1024 * 1024)
  })

  it('leave room for a stream to carry more than one item and to wait between them', () => {
    expect(USE_LIMITS.streamIdleMs).toBeLessThan(USE_LIMITS.maxStreamMs)
    expect(USE_LIMITS.streamItemBytes).toBeLessThan(USE_LIMITS.streamTotalBytes)
  })

  it('let a stream outlast a call and carry more than a call\'s result', () => {
    expect(USE_LIMITS.maxStreamMs).toBeGreaterThan(USE_LIMITS.maxCallMs)
    expect(USE_LIMITS.streamTotalBytes).toBeGreaterThan(USE_LIMITS.resultBytes)
  })
})

describe('a code stream', () => {
  it('delivers its items in order, then settles the final value', async () => {
    const items: string[] = []
    for await (const item of streamed) items.push(item.text)
    expect(items).toEqual(['hello'])
    await expect(streamed.result).resolves.toEqual({ tokens: 1 })
    expect(typeof streamed.cancel).toBe('function')
  })

  it('is one of the two things a handle function may return', async () => {
    const streaming: Promise<unknown> | CodeStream | undefined = handle.reply?.()
    const single: Promise<unknown> | CodeStream | undefined = handle.ping?.()
    expect(streaming).toBe(streamed)
    await expect(single).resolves.toBe(1)
  })
})
