// The rule that keeps an answer going while its model is at work and has no item to send: one usage item at most each `KEEP_ALIVE_MS`, measured from the
// last item that went out, and a count never lower than one the answer sent before.
import { describe, expect, it } from 'vitest'
import { KEEP_ALIVE_MS, createKeepAlive, keepingAlive } from '../keep-alive.js'
import type { ModelFinal, ModelItem } from '../model-types.js'

const count = (inputTokens: number, outputTokens: number): { inputTokens: number, outputTokens: number } => ({ inputTokens, outputTokens })

describe('the usage item for a model at work', () => {
  it('is due once the interval has passed since the answer began, and not before', () => {
    let clock = 0
    const alive = createKeepAlive({ now: () => clock })
    clock = KEEP_ALIVE_MS - 1
    expect(alive.due(count(10, 1))).toBeUndefined()
    clock = KEEP_ALIVE_MS
    expect(alive.due(count(10, 1))).toEqual({ type: 'usage', usage: count(10, 1) })
  })

  it('is measured from the last item that went out, whatever it was, so real items put it off', () => {
    let clock = 0
    const alive = createKeepAlive({ now: () => clock })
    clock = KEEP_ALIVE_MS - 1
    alive.sent()
    clock = 2 * KEEP_ALIVE_MS - 2
    expect(alive.due(count(1, 1))).toBeUndefined()
    clock = 2 * KEEP_ALIVE_MS - 1
    expect(alive.due(count(1, 1))).toBeDefined()
  })

  it('never says a count lower than one it said before, field by field, and keeps what the later one adds', () => {
    let clock = 0
    const alive = createKeepAlive({ now: () => clock })
    const next = (usage: Parameters<typeof alive.due>[0]): ModelItem | undefined => { clock += KEEP_ALIVE_MS; const item = alive.due(usage); alive.sent(); return item }
    expect(next(count(900, 30))?.usage).toEqual(count(900, 30))
    expect(next(count(10, 40))?.usage).toEqual(count(900, 40))
    expect(next({ inputTokens: 5, outputTokens: 5, cachedInputTokens: 100, reasoningTokens: 7 })?.usage).toEqual({ inputTokens: 900, outputTokens: 40, cachedInputTokens: 100, reasoningTokens: 7 })
    expect(next(count(1, 1))?.usage).toEqual({ inputTokens: 900, outputTokens: 40, cachedInputTokens: 100, reasoningTokens: 7 })
  })

  it('tells the one who asked, once, when it first sends one', () => {
    let clock = 0
    let told = 0
    const alive = createKeepAlive({ now: () => clock, onKept: () => { told += 1 } })
    for (let step = 0; step < 4; step += 1) { clock += KEEP_ALIVE_MS; alive.due(count(1, 1)); alive.sent() }
    expect(told).toBe(1)
  })
})

describe('the reading that notes each item', () => {
  async function * source (log: string[]): AsyncGenerator<ModelItem, ModelFinal> {
    try {
      yield { type: 'text', text: 'a' }
      yield { type: 'text', text: 'b' }
      return { stopReason: 'end', usage: count(1, 1) }
    } finally {
      log.push('closed')
    }
  }

  it('passes every item and the final value on, and notes each item as it goes out', async () => {
    let clock = 0
    const alive = createKeepAlive({ now: () => clock })
    const reading = keepingAlive(source([]), alive)
    expect((await reading.next()).value).toEqual({ type: 'text', text: 'a' })
    clock = KEEP_ALIVE_MS
    expect(alive.due(count(1, 1)), 'the item that went out put the interval off').toBeDefined()
    expect((await reading.next()).value).toEqual({ type: 'text', text: 'b' })
    expect(await reading.next()).toEqual({ done: true, value: { stopReason: 'end', usage: count(1, 1) } })
  })

  it('ends what it reads when the reading is ended before its end', async () => {
    const log: string[] = []
    const reading = keepingAlive(source(log), createKeepAlive())
    await reading.next()
    await reading.return({ stopReason: 'cancelled', usage: count(0, 0) })
    expect(log).toEqual(['closed'])
  })
})
