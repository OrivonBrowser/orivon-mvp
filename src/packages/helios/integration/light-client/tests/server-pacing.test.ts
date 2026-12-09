import { describe, expect, it } from 'vitest'
import { ServerPacing } from '../server-pacing.js'
import type { Turn } from '../server-pacing.js'

const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }
const never = new AbortController().signal

/** Starts `count` tasks that hold their turn until released, and returns each one's turn and how many have begun. */
function hold (pacing: ServerPacing, count: number): { turns: Turn[], release: () => void, done: Promise<unknown> } {
  const turns: Turn[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const done = Promise.all(Array.from({ length: count }, async () => await pacing.run(async (turn) => { turns.push(turn); await gate }, never)))
  return { turns, release, done }
}

describe('ServerPacing', () => {
  it('holds nothing back until the server has rate limited', async () => {
    const pacing = new ServerPacing()
    const held = hold(pacing, 40)
    await settle()
    expect(held.turns).toHaveLength(40)
    expect(pacing.allowed).toBe(Infinity)
    held.release()
    await held.done
  })

  it('halves what it asks at once on a rate limit, and queues the rest for a turn', async () => {
    const pacing = new ServerPacing()
    const first = hold(pacing, 8)
    await settle()
    first.turns[0]!.rateLimited()
    expect(pacing.allowed).toBe(4)
    first.release()
    await first.done
    const next = hold(pacing, 10)
    await settle()
    expect(next.turns).toHaveLength(4)
    next.release()
    await next.done
  })

  it('falls once for the requests that were in flight together, and again only for one that began under the lower limit', async () => {
    const pacing = new ServerPacing()
    const first = hold(pacing, 8)
    await settle()
    for (const turn of first.turns) turn.rateLimited()
    expect(pacing.allowed).toBe(4)
    first.release()
    await first.done
    const second = hold(pacing, 4)
    await settle()
    second.turns[0]!.rateLimited()
    expect(pacing.allowed).toBe(2)
    second.turns[1]!.rateLimited()
    expect(pacing.allowed).toBe(2)
    second.release()
    await second.done
  })

  it('never goes below one request at a time', async () => {
    const pacing = new ServerPacing()
    for (let round = 0; round < 6; round++) {
      const held = hold(pacing, 1)
      await settle()
      held.turns[0]!.rateLimited()
      held.release()
      await held.done
    }
    expect(pacing.allowed).toBe(1)
  })

  it('grows back by one for every `limit` good answers, until the server is held to nothing again', async () => {
    const pacing = new ServerPacing()
    const first = hold(pacing, 4)
    await settle()
    first.turns[0]!.rateLimited()
    first.release()
    await first.done
    expect(pacing.allowed).toBe(2)
    const answer = async (): Promise<void> => { await pacing.run(async (turn) => { turn.answered() }, never) }
    await answer()
    expect(pacing.allowed).toBe(2)
    await answer()
    expect(pacing.allowed).toBe(3)
    for (let answers = 0; answers < 3; answers++) await answer()
    expect(pacing.allowed).toBe(4)
    for (let answers = 0; answers < 600; answers++) await answer()
    expect(pacing.allowed).toBe(Infinity)
  })

  it('lets a request waiting for its turn give up, with the reason, without ever having held one', async () => {
    const pacing = new ServerPacing()
    const first = hold(pacing, 2)
    await settle()
    first.turns[0]!.rateLimited()
    const cancel = new AbortController()
    let began = false
    const waiting = pacing.run(async () => { began = true }, cancel.signal)
    cancel.abort(new Error('cancelled'))
    await expect(waiting).rejects.toThrow('cancelled')
    first.release()
    await first.done
    await settle()
    expect(began).toBe(false)
  })
})
