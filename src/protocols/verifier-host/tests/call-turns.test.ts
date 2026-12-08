// The calls of a row are shared out by profile space, bounded in each, and forgotten once they are over.
import { describe, expect, it } from 'vitest'
import { FRONT_TURNS } from '../../resolution/slots.js'
import { CALLS_AT_ONCE, CallTurns, RowBusy, SPACE_CALLS_AT_ONCE, SPACE_CALLS_QUEUED } from '../call-turns.js'

const tick = async (): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, 5) })

interface Counter { now: number, most: number }
const counter = (): Counter => ({ now: 0, most: 0 })

/** A call that counts itself in each of `counters` and runs until `finish` is called. */
function held (...counters: Counter[]): { task: () => Promise<void>, finish: () => void } {
  let finish = (): void => {}
  const task = async (): Promise<void> => {
    for (const each of counters) { each.now++; each.most = Math.max(each.most, each.now) }
    await new Promise<void>((resolve) => { finish = resolve })
    for (const each of counters) each.now--
  }
  return { task, finish: () => { finish() } }
}

describe('the calls of a row', () => {
  it('are at most a space\'s share at once for each profile space, and at most the row\'s at once for all of them', async () => {
    const turns = new CallTurns()
    const row = counter()
    const spaces = new Map(['a', 'b', 'c'].map((space) => [space, counter()]))
    const calls = [...spaces].flatMap(([space, own]) => Array.from({ length: 10 }, () => ({ space, ...held(row, own) })))
    const done = calls.map(async (call) => await turns.run('row', call.space, call.task))
    await tick()
    expect(row.now).toBe(CALLS_AT_ONCE)
    for (let round = 0; round < 12; round++) { for (const call of calls) call.finish(); await tick() }
    await Promise.all(done)
    expect(row.most).toBe(CALLS_AT_ONCE)
    for (const own of spaces.values()) expect(own.most).toBeLessThanOrEqual(SPACE_CALLS_AT_ONCE)
  })

  it('leave a space with room beside one that asks for all it may', async () => {
    const turns = new CallTurns()
    const running = counter()
    const hog = Array.from({ length: SPACE_CALLS_QUEUED }, () => held(running))
    const hogs = hog.map(async (call) => await turns.run('row', 'hog', call.task))
    await tick()
    expect(running.now).toBe(SPACE_CALLS_AT_ONCE)
    let ran = false
    const other = turns.run('row', 'other', async () => { ran = true })
    await tick()
    expect(ran).toBe(true)
    await other
    for (let round = 0; round < SPACE_CALLS_QUEUED; round++) { for (const call of hog) call.finish(); await tick() }
    await Promise.all(hogs)
  })

  it('let a call only being kept for later in after the ones something waits on, and still once in FRONT_TURNS + 1 turns while both wait', async () => {
    const turns = new CallTurns()
    const running = counter()
    const hogs = Array.from({ length: SPACE_CALLS_AT_ONCE }, () => held(running))
    const busy = hogs.map(async (call) => await turns.run('row', 'space', call.task))
    const started: string[] = []
    const wait = async (name: string, behind = false): Promise<void> => await turns.run('row', 'space', async () => { started.push(name) }, undefined, behind ? { behind: true } : undefined)
    const waiting = [wait('later', true), ...Array.from({ length: FRONT_TURNS + 1 }, (_, index) => wait(`now${String(index)}`))]
    await tick()
    expect(started).toEqual([])
    for (const call of hogs) call.finish()
    await Promise.all([...busy, ...waiting])
    expect(started).toEqual([...Array.from({ length: FRONT_TURNS }, (_, index) => `now${String(index)}`), 'later', `now${String(FRONT_TURNS)}`])
  })

  it('refuse a space\'s call past the queue it may have, and take it again once the queue has room', async () => {
    const turns = new CallTurns()
    const running = counter()
    const queued = Array.from({ length: SPACE_CALLS_QUEUED }, () => held(running))
    const done = queued.map(async (call) => await turns.run('row', 'hog', call.task))
    await expect(turns.run('row', 'hog', async () => 1)).rejects.toBeInstanceOf(RowBusy)
    await expect(turns.run('row', 'other', async () => 2)).resolves.toBe(2)
    for (let round = 0; round < SPACE_CALLS_QUEUED; round++) { for (const call of queued) call.finish(); await tick() }
    await Promise.all(done)
    await expect(turns.run('row', 'hog', async () => 3)).resolves.toBe(3)
  })

  it('keep nothing of a row or a space once nothing of it is running or waiting, whether its calls ended, failed or gave up in the queue', async () => {
    const turns = new CallTurns()
    const running = counter()
    await turns.run('row-a', 'space', async () => 1)
    await turns.run('scope-b', 'space', async () => { throw new Error('failed') }).catch(() => undefined)
    const hogs = Array.from({ length: SPACE_CALLS_AT_ONCE }, () => held(running))
    const busy = hogs.map(async (call) => await turns.run('scope-c', 'space', call.task))
    const stop = new AbortController()
    const waiting = turns.run('scope-c', 'space', async () => 1, stop.signal).catch((error: unknown) => error)
    await tick()
    expect(turns.size).toBe(1)
    stop.abort(new Error('gave up'))
    expect(await waiting).toMatchObject({ message: 'gave up' })
    for (const call of hogs) call.finish()
    await Promise.all(busy)
    expect(turns.size).toBe(0)
  })
})
