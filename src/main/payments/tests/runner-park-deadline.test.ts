// A payment parked before a signature is ended by itself when the site stops accepting it, a fee wait included, and a relaunch takes up a fee wait where it was.
import { describe, expect, it } from 'vitest'
import { AddressHeldError, FeeNotCovered, FeeOutOfBounds, WATCH_INTERVAL_MS } from '../executors/executor.js'
import { closes, fakeExecutor, NOW, planOf } from './payments-fixture.js'
import { DEADLINE_WAIT_NOW } from '../payments-view.js'
import { rig, TWO } from './runner-rig.js'

/** Not the hour of the watch of kept legs, which a relaunch arms through the same clock. */
const DEADLINE = NOW + 1_800_000

/** The timers the runner asks for, by the `after` it is given: what is armed and not cancelled is what waits. */
function clock () {
  const timers: Array<{ ms: number, fire: () => void, cancelled: boolean }> = []
  const after = (ms: number, fire: () => void): (() => void) => {
    const timer = { ms, fire: () => { timer.cancelled = true; fire() }, cancelled: false }
    timers.push(timer)
    return () => { timer.cancelled = true }
  }
  return { after, armed: () => timers.filter((timer) => !timer.cancelled) }
}

const PARKS = [
  ['a fee the paying address cannot cover', () => { throw new FeeNotCovered() }],
  ['a fee that cannot be read', () => { throw new FeeOutOfBounds('unreadable') }],
  ['a fee above what Orivon pays', () => { throw new FeeOutOfBounds('too-high') }],
  ['a signature the person closed', closes],
  ['an earlier payment from the address that was not sent', () => { throw new AddressHeldError() }]
] as const

describe('a payment parked before a signature when the site stops accepting it', () => {
  it.each(PARKS)('ends by itself at the deadline, whichever way it was parked (%s), and asks nothing again', async (_name, stop) => {
    const timers = clock()
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) stop() } })
    const ctx = rig({ executors: [executor], after: timers.after })
    const begun = ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', actions: ['ask-again'] })
    expect(timers.armed().map((timer) => timer.ms)).toEqual([DEADLINE - NOW])
    const asks = executor.started.length
    ctx.clock.at = DEADLINE
    timers.armed()[0]?.fire()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(JSON.parse(ctx.file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'wait-lapsed' })
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: the deadline the site set for this payment passed.', actions: ['dismiss'] })
    expect(executor.started).toHaveLength(asks)
    expect(timers.armed()).toEqual([])
  })

  it('is not offered Ask again once the deadline has passed, though the timer has not woken yet', async () => {
    const timers = clock()
    const ctx = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new FeeNotCovered() } })], after: timers.after })
    ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    ctx.clock.at = DEADLINE
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', now: DEADLINE_WAIT_NOW, actions: [] })
    expect(ctx.runner.view().items[0]?.now).not.toMatch(/Ask again/)
    timers.armed()[0]?.fire()
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', actions: ['dismiss'] })
  })

  it('is ended as soon as it is asked again past the deadline, and the leg is not signed', async () => {
    const timers = clock()
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new FeeNotCovered() } })
    const ctx = rig({ executors: [executor], after: timers.after })
    ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    ctx.clock.at = DEADLINE + 1
    expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(2)
    expect(JSON.parse(ctx.file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'deadline-passed' })
  })

  it('arms nothing for a payment the site gave no deadline, and cancels the timer when it is asked again in time', async () => {
    const timers = clock()
    let short = true
    const open = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new FeeNotCovered() } })], after: timers.after })
    open.runner.begin(planOf(TWO))
    await open.runner.settled()
    expect(timers.armed()).toEqual([])
    const timed = clock()
    const ctx = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2 && short) throw new FeeNotCovered() } })], after: timed.after })
    const begun = ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    const waiting = timed.armed()
    expect(waiting).toHaveLength(1)
    short = false
    ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)
    expect(waiting[0]?.cancelled).toBe(true)
    await ctx.runner.settled()
    expect(timed.armed()).toEqual([])
    expect(begun.ok && await begun.outcome).toBe('paid')
  })

  it('cancels what it armed when the runner stops', async () => {
    const timers = clock()
    const ctx = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new FeeNotCovered() } })], after: timers.after })
    ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    expect(timers.armed()).toHaveLength(1)
    ctx.runner.stop()
    expect(timers.armed()).toEqual([])
  })
})

describe('a payment parked before a signature that its deadline ended', () => {
  it.each(PARKS)('is listed against no service, whichever way it was parked (%s), and is not after a relaunch', async (_name, stop) => {
    const timers = clock()
    const ctx = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) stop() } })], after: timers.after })
    ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    ctx.clock.at = DEADLINE
    timers.armed()[0]?.fire()
    expect(JSON.parse(ctx.file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'wait-lapsed' })
    expect(ctx.runner.problems()).toEqual([])
    ctx.runner.stop()
    const second = rig({ dir: ctx.dir, executors: [fakeExecutor('fake')] })
    second.runner.resume()
    expect(second.runner.view().items[0]).toMatchObject({ status: 'stopped' })
    expect(second.runner.problems()).toEqual([])
  })
})

describe('a relaunch while a payment waits for its network fee', () => {
  it('takes the payment up where it was: asked again for its signature, parked again while the fee is short, and paid once it is covered', async () => {
    let short = true
    const first = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new FeeNotCovered() } })] })
    const begun = first.runner.begin(planOf(TWO))
    await first.runner.settled()
    expect(first.runner.view().items[0]).toMatchObject({ status: 'waiting' })
    first.runner.stop()

    const executor = fakeExecutor('fake', { start: () => { if (short) throw new FeeNotCovered() } })
    const second = rig({ dir: first.dir, executors: [executor] })
    second.runner.resume()
    await second.runner.settled()
    // The paying tab is gone: the signature is asked over the wallet's page, and the fee is still short, so it waits again with the same words and the button.
    expect(executor.started.map((input) => input.payer)).toEqual([{ origin: 'https://shop.eth', background: true }])
    expect(second.runner.view().items[0]).toMatchObject({ status: 'waiting', actions: ['ask-again'] })
    expect(second.runner.view().items[0]?.now).toMatch(/does not hold enough for its network fee/)
    expect(JSON.parse(second.file()).payments[0].legs.map((leg: { state: string }) => leg.state)).toEqual(['done', 'awaiting-signature'])

    short = false
    expect(second.runner.askAgain(second.runner.view().items[0]?.id as string)).toBe(true)
    await second.runner.settled()
    expect(second.runner.view().items).toEqual([])
    expect(executor.started).toHaveLength(2)
    expect(begun.ok).toBe(true)
  })

  it('ends the payment at the deadline when the relaunch is past it, and signs nothing', async () => {
    const first = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new FeeNotCovered() } })] })
    first.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await first.runner.settled()
    first.runner.stop()
    const executor = fakeExecutor('fake')
    const second = rig({ dir: first.dir, executors: [executor] })
    second.clock.at = DEADLINE + 1
    second.runner.resume()
    await second.runner.settled()
    expect(executor.started).toEqual([])
    expect(JSON.parse(second.file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'deadline-passed' })
  })

  it('arms the deadline again for a fee wait parked in the new launch', async () => {
    const first = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new FeeNotCovered() } })] })
    first.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await first.runner.settled()
    first.runner.stop()
    const timers = clock()
    const second = rig({ dir: first.dir, executors: [fakeExecutor('fake', { start: () => { throw new FeeNotCovered() } })], after: timers.after })
    second.runner.resume()
    await second.runner.settled()
    expect(timers.armed().map((timer) => timer.ms).sort((a, b) => a - b)).toEqual([DEADLINE - NOW, WATCH_INTERVAL_MS])
    second.clock.at = DEADLINE
    timers.armed().find((timer) => timer.ms === DEADLINE - NOW)?.fire()
    expect(JSON.parse(second.file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'wait-lapsed' })
  })
})
