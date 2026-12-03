import { describe, expect, it } from 'vitest'
import { PartitionSlots } from '../partition-slots.js'

/** A task that is entered when it starts and ends when told to, so a test can tell "waiting" from "running" without a timer. */
function held (): { task: () => Promise<void>, started: () => boolean, letGo: () => void } {
  let started = false
  let letGo!: () => void
  const task = async (): Promise<void> => {
    started = true
    await new Promise<void>((resolve) => { letGo = resolve })
  }
  return { task, started: () => started, letGo: () => { letGo() } }
}

const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve() }

describe('PartitionSlots', () => {
  it('holds a partition to its share while the slots are free, and runs its other tasks as its own end', async () => {
    const slots = new PartitionSlots(12, 4)
    const tasks = Array.from({ length: 6 }, held)
    const runs = tasks.map(async (one) => await slots.run(one.task, undefined, 'a'))
    await settle()
    expect(tasks.map((one) => one.started())).toEqual([true, true, true, true, false, false])
    tasks[0]!.letGo()
    await settle()
    expect(tasks.map((one) => one.started())).toEqual([true, true, true, true, true, false])
    for (const one of tasks) { await settle(); one.letGo() }
    await Promise.all(runs)
  })

  it('leaves a second partition its turn however many tasks the first has hung', async () => {
    const slots = new PartitionSlots(12, 4)
    const hung = Array.from({ length: 16 }, held)
    const runs = hung.map(async (one) => await slots.run(one.task, undefined, 'evil'))
    await settle()
    expect(hung.filter((one) => one.started())).toHaveLength(4)
    expect(slots.free).toBe(true)
    const other = held()
    const asked = slots.run(other.task, undefined, 'victim')
    await settle()
    expect(other.started()).toBe(true)
    other.letGo()
    await asked
    for (const one of hung) { await settle(); one.letGo() }
    await Promise.all(runs)
  })

  it('serves a partition\'s waiting tasks in the order they came, and another partition\'s task is not held behind them', async () => {
    const slots = new PartitionSlots(2, 1)
    const order: string[] = []
    const gates = new Map<string, () => void>()
    const run = async (name: string, partition: string): Promise<void> => await slots.run(async () => {
      order.push(name)
      await new Promise<void>((resolve) => { gates.set(name, resolve) })
    }, undefined, partition)
    const runs = [run('a1', 'a'), run('a2', 'a'), run('a3', 'a'), run('b1', 'b')]
    await settle()
    expect(order).toEqual(['a1', 'b1'])
    gates.get('a1')!()
    await settle()
    expect(order).toEqual(['a1', 'b1', 'a2'])
    gates.get('a2')!()
    await settle()
    expect(order).toEqual(['a1', 'b1', 'a2', 'a3'])
    for (const name of ['b1', 'a3']) gates.get(name)!()
    await Promise.all(runs)
  })

  it('gives up a task that waits for its partition\'s share when its caller leaves, and keeps the share for the next', async () => {
    const slots = new PartitionSlots(12, 1)
    const first = held()
    const running = slots.run(first.task, undefined, 'a')
    const leaves = new AbortController()
    const waiting = held()
    const given = slots.run(waiting.task, leaves.signal, 'a')
    const reason = new Error('cancelled')
    leaves.abort(reason)
    await expect(given).rejects.toBe(reason)
    expect(waiting.started()).toBe(false)
    const next = held()
    const after = slots.run(next.task, undefined, 'a')
    await settle()
    expect(next.started()).toBe(false)
    first.letGo()
    await running
    await settle()
    expect(next.started()).toBe(true)
    next.letGo()
    await after
  })

  it('gives up a task that waits for a slot of the whole when its caller leaves, and frees the place it held in its partition', async () => {
    const slots = new PartitionSlots(1, 1)
    const other = held()
    const hog = slots.run(other.task, undefined, 'b')
    const leaves = new AbortController()
    const waiting = held()
    const given = slots.run(waiting.task, leaves.signal, 'a')
    await settle()
    leaves.abort(new Error('cancelled'))
    await expect(given).rejects.toThrow('cancelled')
    other.letGo()
    await hog
    const next = held()
    const after = slots.run(next.task, undefined, 'a')
    await settle()
    expect(next.started()).toBe(true)
    next.letGo()
    await after
    expect(waiting.started()).toBe(false)
  })

  it('does not hold a task that names no partition to a share, nor a pool that sets none', async () => {
    const shared = new PartitionSlots(5, 1)
    const unnamed = Array.from({ length: 5 }, held)
    const runs = unnamed.map(async (one) => await shared.run(one.task))
    const unlimited = new PartitionSlots(5)
    const alone = Array.from({ length: 5 }, held)
    const more = alone.map(async (one) => await unlimited.run(one.task, undefined, 'a'))
    await settle()
    expect(unnamed.every((one) => one.started())).toBe(true)
    expect(alone.every((one) => one.started())).toBe(true)
    for (const one of [...unnamed, ...alone]) one.letGo()
    await Promise.all([...runs, ...more])
  })

  it('lets a task in front go before one behind, in a partition\'s own line and in the line of the whole', async () => {
    const behind = { behind: true }
    for (const partition of [undefined, 'a']) {
      const slots = new PartitionSlots(1, 1)
      const order: string[] = []
      const gates = new Map<string, () => void>()
      const run = async (name: string, claim?: { behind: boolean }): Promise<void> => await slots.run(async () => {
        order.push(name)
        await new Promise<void>((resolve) => { gates.set(name, resolve) })
      }, undefined, partition, claim)
      const runs = [run('first'), run('later', behind), run('front')]
      await settle()
      gates.get('first')!()
      await settle()
      expect(order, String(partition)).toEqual(['first', 'front'])
      gates.get('front')!()
      await settle()
      gates.get('later')!()
      await Promise.all(runs)
      expect(order, String(partition)).toEqual(['first', 'front', 'later'])
    }
  })

  it('forgets a partition once nothing of it runs or waits', async () => {
    const slots = new PartitionSlots(3, 1)
    for (let i = 0; i < 50; i++) await slots.run(async () => {}, undefined, `p${String(i)}`)
    expect((slots as unknown as { queues: Map<string, unknown> }).queues.size).toBe(0)
  })

  it('refuses a share that is not a slot', () => {
    expect(() => new PartitionSlots(4, 0)).toThrow('at least one slot')
    expect(() => new PartitionSlots(4, 1.5)).toThrow('at least one slot')
  })
})
