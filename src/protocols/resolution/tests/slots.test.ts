import { describe, expect, it } from 'vitest'
import { Slots } from '../slots.js'

/** Resolves once `task()` has genuinely been entered, so a test can tell
 * "still queued" from "running" without a real timer. */
function deferred<T> (): { promise: Promise<T>, resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('Slots', () => {
  it('runs up to the limit at once, and queues the rest', async () => {
    const slots = new Slots(2)
    const gates = [deferred<void>(), deferred<void>(), deferred<void>()]
    const order: number[] = []
    const runs = gates.map((gate, i) => slots.run(async () => { order.push(i); await gate.promise }))

    await Promise.resolve() // let the first two tasks actually start
    expect(order).toEqual([0, 1])

    gates[0]!.resolve()
    await runs[0]
    await Promise.resolve()
    expect(order).toEqual([0, 1, 2])

    gates[1]!.resolve()
    gates[2]!.resolve()
    await Promise.all(runs)
  })

  it('never lets more than `limit` tasks run at once, even under a burst of releases', async () => {
    const slots = new Slots(3)
    let active = 0
    let peak = 0
    const task = async (): Promise<void> => {
      active++
      peak = Math.max(peak, active)
      await Promise.resolve()
      await Promise.resolve()
      active--
    }
    await Promise.all(Array.from({ length: 20 }, async () => await slots.run(task)))
    expect(peak).toBeLessThanOrEqual(3)
  })

  it('lets queued callers in at once when the limit is raised, and keeps running tasks when it is lowered', async () => {
    const slots = new Slots(3)
    const gates = Array.from({ length: 6 }, () => deferred<void>())
    const started: number[] = []
    const runs = gates.map((gate, i) => slots.run(async () => { started.push(i); await gate.promise }))
    await settle()
    expect(started).toEqual([0, 1, 2])

    slots.setLimit(1)
    gates[0]!.resolve()
    gates[1]!.resolve()
    await settle()
    expect(started).toEqual([0, 1, 2])
    gates[2]!.resolve()
    await settle()
    expect(started).toEqual([0, 1, 2, 3])

    slots.setLimit(Infinity)
    await settle()
    expect(started).toEqual([0, 1, 2, 3, 4, 5])
    for (const gate of gates) gate.resolve()
    await Promise.all(runs)
  })

  it('hands a freed slot to the longest-waiting caller first', async () => {
    const slots = new Slots(1)
    const gate = deferred<void>()
    const order: number[] = []
    const first = slots.run(async () => { await gate.promise })
    const second = slots.run(async () => { order.push(2) })
    const third = slots.run(async () => { order.push(3) })

    gate.resolve()
    await first
    await second
    await third
    expect(order).toEqual([2, 3])
  })

  it('a queued caller aborts out of the queue, rejecting with the signal reason, without ever running', async () => {
    const slots = new Slots(1)
    const gate = deferred<void>()
    const holder = slots.run(async () => { await gate.promise })
    const controller = new AbortController()
    let ran = false
    const queued = slots.run(async () => { ran = true }, controller.signal)

    controller.abort(new Error('gave up'))
    await expect(queued).rejects.toThrow('gave up')

    gate.resolve()
    await holder
    expect(ran).toBe(false)
  })

  it('rejects immediately for a signal that is already aborted', async () => {
    const slots = new Slots(1)
    const controller = new AbortController()
    controller.abort(new Error('already gone'))
    await expect(slots.run(async () => {}, controller.signal)).rejects.toThrow('already gone')
  })

  it('an aborted waiter does not leave a gap: the next real waiter still gets the slot', async () => {
    const slots = new Slots(1)
    const gate = deferred<void>()
    const holder = slots.run(async () => { await gate.promise })
    const controller = new AbortController()
    const aborted = slots.run(async () => {}, controller.signal)
    let secondRan = false
    const second = slots.run(async () => { secondRan = true })

    controller.abort(new Error('gone'))
    await expect(aborted).rejects.toThrow()

    gate.resolve()
    await holder
    await second
    expect(secondRan).toBe(true)
  })

  // The bug this fixes: a released slot was briefly counted as free (active--
  // then the waiter's OWN active++ only ran a microtask later, once its await
  // resumed), so a brand-new run() call arriving in that window could take the
  // slot a queued waiter was waiting for, and both would then hold it at once.
  it('a released slot never lets a brand-new caller run alongside the waiter it was meant for', async () => {
    const slots = new Slots(1)
    const gate = deferred<void>()
    let concurrent = 0
    let sawTwoAtOnce = false
    const track = async (): Promise<void> => {
      concurrent++
      if (concurrent > 1) sawTwoAtOnce = true
      await Promise.resolve()
      concurrent--
    }
    const holder = slots.run(async () => { await gate.promise; await track() })
    const waiter = slots.run(track)
    gate.resolve()
    await holder
    // A caller arriving right as the slot is released -- the same moment a
    // pre-fix implementation would have let both run at once.
    const newcomer = slots.run(track)
    await Promise.all([waiter, newcomer])
    expect(sawTwoAtOnce).toBe(false)
  })
})

describe('Slots with waiters behind', () => {
  /** A pool of one slot that is held, and what ran once it was let go, in order. */
  function held (): { queue: (name: string, claim?: { behind: boolean }, signal?: AbortSignal) => Promise<void>, release: () => Promise<string[]> } {
    const slots = new Slots(1)
    const gate = deferred<void>()
    const ran: string[] = []
    const runs: Array<Promise<void>> = [slots.run(async () => { await gate.promise })]
    return {
      queue: async (name, claim, signal) => {
        const run = slots.run(async () => { ran.push(name) }, signal, claim)
        runs.push(run.catch(() => {}))
        await run
      },
      release: async () => {
        gate.resolve()
        await Promise.all(runs)
        return ran
      }
    }
  }
  const behind = { behind: true }
  /** Queues without waiting for the run: the slot is held, so nothing settles until `release`. */
  const add = (pool: ReturnType<typeof held>, names: string, claim?: { behind: boolean }): void => {
    for (const name of names.split(' ')) void pool.queue(name, claim)
  }

  it('hands a freed slot to a caller in front before one behind that queued earlier', async () => {
    const pool = held()
    add(pool, 'b1', behind)
    add(pool, 'f1')
    expect(await pool.release()).toEqual(['f1', 'b1'])
  })

  it('still gives those behind one grant in four while callers in front keep coming, each side in its own order', async () => {
    const pool = held()
    add(pool, 'b1 b2 b3', behind)
    add(pool, 'f1 f2 f3 f4 f5 f6 f7 f8 f9')
    expect(await pool.release()).toEqual(['f1', 'f2', 'f3', 'b1', 'f4', 'f5', 'f6', 'b2', 'f7', 'f8', 'f9', 'b3'])
  })

  it('runs those behind straight away, in order, while nothing is in front of them', async () => {
    const pool = held()
    add(pool, 'b1 b2 b3', behind)
    expect(await pool.release()).toEqual(['b1', 'b2', 'b3'])
  })

  it('counts the turns passed to the front only while somebody behind is waiting', async () => {
    const slots = new Slots(1)
    const ran: string[] = []
    const run = async (name: string, claim?: { behind: boolean }): Promise<void> => await slots.run(async () => { ran.push(name) }, undefined, claim)
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map(async (name) => await run(name)))
    ran.length = 0
    const gate = deferred<void>()
    const holder = slots.run(async () => { await gate.promise })
    const waiting = [run('b1', behind), ...['f1', 'f2', 'f3', 'f4'].map(async (name) => await run(name))]
    gate.resolve()
    await Promise.all([holder, ...waiting])
    expect(ran).toEqual(['f1', 'f2', 'f3', 'b1', 'f4'])
  })

  it('treats a waiter whose claim is raised while it waits as one in front', async () => {
    const pool = held()
    const raised = { behind: true }
    add(pool, 'b1', behind)
    add(pool, 'b2', raised)
    raised.behind = false
    expect(await pool.release()).toEqual(['b2', 'b1'])
  })

  it('takes an aborted waiter behind out of the queue, and it never runs', async () => {
    const pool = held()
    const controller = new AbortController()
    const gone = pool.queue('b1', behind, controller.signal)
    add(pool, 'b2', behind)
    add(pool, 'f1')
    controller.abort(new Error('gone'))
    await expect(gone).rejects.toThrow('gone')
    expect(await pool.release()).toEqual(['f1', 'b2'])
  })

  it('starts a task at once when a slot is free, whatever its claim', async () => {
    const slots = new Slots(2)
    await expect(slots.run(async () => 'ran', undefined, behind)).resolves.toBe('ran')
  })
})

describe('Slots with a cap on those behind while a task in front waits or runs', () => {
  /** Tasks that run until `end(name)`, the names of those that have started in order, and the pool. */
  function pool (limit: number, cap: number | undefined) {
    const slots = new Slots(limit, cap)
    const gates = new Map<string, ReturnType<typeof deferred<void>>>()
    const started: string[] = []
    const runs: Array<Promise<void>> = []
    return {
      started,
      add: (names: string, claim?: { behind: boolean }): void => {
        for (const name of names.split(' ')) {
          const gate = deferred<void>()
          gates.set(name, gate)
          runs.push(slots.run(async () => { started.push(name); await gate.promise }, undefined, claim))
        }
      },
      end: async (name: string): Promise<void> => { gates.get(name)?.resolve(); await settle() },
      finish: async (): Promise<void> => { for (const gate of gates.values()) gate.resolve(); await Promise.all(runs) }
    }
  }
  const behind = { behind: true }

  it('lets no task behind in while a task in front waits and as many run behind as the cap says, whatever turn those behind are due', async () => {
    const slots = pool(2, 1)
    slots.add('h1', behind)
    slots.add('h2')
    slots.add('b2', behind)
    slots.add('f1 f2 f3 f4')
    await settle()
    for (const name of ['h2', 'f1', 'f2', 'f3']) await slots.end(name)
    // Without the cap, b2 has the fourth turn and f4 waits for it.
    expect(slots.started).toEqual(['h1', 'h2', 'f1', 'f2', 'f3', 'f4'])
    await slots.end('h1')
    expect(slots.started).toEqual(['h1', 'h2', 'f1', 'f2', 'f3', 'f4', 'b2'])
    await slots.finish()
  })

  it('lets those behind in again, in the turn they are due, once the ones running behind are under the cap', async () => {
    const slots = pool(2, 1)
    slots.add('h1', behind)
    slots.add('h2')
    slots.add('b2', behind)
    slots.add('f1 f2 f3 f4')
    await settle()
    await slots.end('h1')
    for (const name of ['h2', 'f1']) await slots.end(name)
    expect(slots.started).toEqual(['h1', 'h2', 'f1', 'f2', 'f3'])
    await slots.end('f2')
    expect(slots.started).toEqual(['h1', 'h2', 'f1', 'f2', 'f3', 'b2'])
    await slots.finish()
  })

  it('lets as many run behind as the limit says while no task is in front', async () => {
    const slots = pool(3, 1)
    slots.add('b1 b2 b3 b4', behind)
    await settle()
    expect(slots.started).toEqual(['b1', 'b2', 'b3'])
    await slots.end('b1')
    expect(slots.started).toEqual(['b1', 'b2', 'b3', 'b4'])
    await slots.finish()
  })

  it('holds a task behind back, whether it waits or arrives with a slot free, while one in front is running and the tasks behind that run are all the cap allows', async () => {
    const slots = pool(3, 1)
    slots.add('b1 b2', behind)
    slots.add('f1')
    slots.add('b3', behind)
    await settle()
    expect(slots.started).toEqual(['b1', 'b2', 'f1'])
    await slots.end('b1')
    expect(slots.started).toEqual(['b1', 'b2', 'f1'])
    slots.add('b4', behind)
    await settle()
    expect(slots.started).toEqual(['b1', 'b2', 'f1'])
    await slots.end('f1')
    expect(slots.started).toEqual(['b1', 'b2', 'f1', 'b3', 'b4'])
    await slots.finish()
  })

  it('says whether a task in front waits or runs, as it is now: not for those behind, and not once the last in front has ended', async () => {
    const slots = new Slots(1, 1)
    expect(slots.frontBusy).toBe(false)
    const gate = deferred<void>()
    const behindRun = slots.run(async () => { await gate.promise }, undefined, behind)
    await settle()
    expect(slots.frontBusy).toBe(false)
    // A task in front that waits for the slot counts as much as one that runs.
    const front = slots.run(async () => undefined)
    expect(slots.frontBusy).toBe(true)
    gate.resolve()
    await Promise.all([behindRun, front])
    expect(slots.frontBusy).toBe(false)
  })

  it('is no cap at all when none is given', async () => {
    const slots = pool(2, undefined)
    slots.add('h1', behind)
    slots.add('h2')
    slots.add('b2', behind)
    slots.add('f1 f2 f3 f4')
    await settle()
    for (const name of ['h2', 'f1', 'f2', 'f3']) await slots.end(name)
    expect(slots.started).toEqual(['h1', 'h2', 'f1', 'f2', 'f3', 'b2'])
    await slots.finish()
  })
})
