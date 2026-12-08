// The calls of a row are shared out by profile space, bounded in each, and forgotten once they are over.
import { describe, expect, it } from 'vitest'
import { FRONT_TURNS } from '../../resolution/slots.js'
import { CALLS_AT_ONCE, CallTurns, RowBusy, SPACE_CALLS_AT_ONCE, SPACE_CALLS_QUEUED, SPACE_LATER_CALLS_AT_ONCE } from '../call-turns.js'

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

  it('hold the calls only being kept for later in a space to the few they may have at once while a call something waits on is queued or running in it, the turn they are due included', async () => {
    const turns = new CallTurns()
    const running = counter()
    const later = Array.from({ length: SPACE_LATER_CALLS_AT_ONCE }, () => held(running))
    const now = Array.from({ length: SPACE_CALLS_AT_ONCE - SPACE_LATER_CALLS_AT_ONCE }, () => held(running))
    const busy = [...later.map(async (call) => await turns.run('row', 'space', call.task, undefined, { behind: true })), ...now.map(async (call) => await turns.run('row', 'space', call.task))]
    const started: string[] = []
    const call = async (name: string, claim?: { behind: boolean }): Promise<void> => await turns.run('row', 'space', async () => { started.push(name) }, undefined, claim)
    const waiting = [call('later', { behind: true }), ...Array.from({ length: FRONT_TURNS + 1 }, async (_, index) => await call(`now${String(index)}`))]
    await tick()
    expect(running.now).toBe(SPACE_CALLS_AT_ONCE)
    expect(started).toEqual([])
    // The call kept for later is due after FRONT_TURNS calls in front, but the space already has as many of those as it may while a call in front waits.
    now[0]?.finish()
    await tick()
    const inFront = Array.from({ length: FRONT_TURNS + 1 }, (_, index) => `now${String(index)}`)
    expect(started).toEqual(inFront)
    // Nor is one let in while the calls in front are running: only once none is left in front.
    for (const finished of now.slice(1)) finished.finish()
    await tick()
    expect(started).toEqual([...inFront, 'later'])
    for (const finished of later) finished.finish()
    await Promise.all([...busy, ...waiting])
  })

  it('let the calls only being kept for later have the whole share of a space while no call something waits on queues for it', async () => {
    const turns = new CallTurns()
    const running = counter()
    const later = Array.from({ length: SPACE_CALLS_AT_ONCE + 2 }, () => held(running))
    const done = later.map(async (call) => await turns.run('row', 'space', call.task, undefined, { behind: true }))
    await tick()
    expect(running.now).toBe(SPACE_CALLS_AT_ONCE)
    later[0]?.finish()
    await tick()
    expect(running.now).toBe(SPACE_CALLS_AT_ONCE)
    for (let round = 0; round < 3; round++) { for (const call of later) call.finish(); await tick() }
    await Promise.all(done)
  })

  it('tell a call only being kept for later to give way while a call something waits on is queued or running in its space, and not before or after, nor for another space\'s', async () => {
    const turns = new CallTurns()
    const gives = async (space: string, claim?: { behind: boolean }): Promise<boolean> => await turns.run('row', space, async ({ givesWay }) => givesWay, undefined, claim)
    expect(await gives('space', { behind: true })).toBe(false)
    const page = held()
    const reading = turns.run('row', 'space', page.task)
    await tick()
    expect(await gives('space', { behind: true })).toBe(true)
    expect(await gives('space')).toBe(false)
    expect(await gives('other', { behind: true })).toBe(false)
    page.finish()
    await reading
    expect(await gives('space', { behind: true })).toBe(false)
  })

  it('tell a call that waited for its turn to give way by what its claim says at its turn: one a call in front joined while it waited does not, one nobody joined does', async () => {
    const turns = new CallTurns()
    const running = counter()
    const hogs = Array.from({ length: SPACE_CALLS_AT_ONCE }, () => held(running))
    const busy = hogs.map(async (call) => await turns.run('row', 'space', call.task))
    const joined = { behind: true }
    const alone = { behind: true }
    const waiting = [joined, alone].map(async (claim) => await turns.run('row', 'space', async ({ givesWay }) => givesWay, undefined, claim))
    await tick()
    joined.behind = false
    for (const call of hogs.slice(0, 2)) call.finish()
    expect(await Promise.all(waiting)).toEqual([false, true])
    for (const call of hogs.slice(2)) call.finish()
    await Promise.all(busy)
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
