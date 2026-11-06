import { describe, expect, it } from 'vitest'
import { FEE_NOT_COVERED_WORDS, FeeNotCovered, LegError } from '../executors/executor.js'
import { fakeExecutor, planOf } from './payments-fixture.js'
import { rig, TWO } from './runner-rig.js'

describe('a payment whose network fee the paying address cannot cover when its turn comes', () => {
  it('ends a first leg with a reason of its own, logs the executor\'s words with the coin the fee is paid in, keeps a record that tells the person, and lists no service for it', async () => {
    const logs: string[] = []
    const executor = fakeExecutor('fake', { start: () => { throw new FeeNotCovered() } })
    const ctx = rig({ executors: [executor], logs })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.started).toHaveLength(1)
    expect(logs.join('\n')).toContain(FEE_NOT_COVERED_WORDS)
    expect(logs.join('\n')).toContain('a payment stopped before anything was sent')
    expect(logs.join('\n')).toContain('the network fee is paid in Ether')
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: expect.stringMatching(/the paying address did not hold enough for a step and its network fee, which is paid in Ether, so nothing more was sent/), ifItStops: 'Nothing was sent.', actions: ['dismiss'] })
    expect(ctx.runner.view().items[0]?.now).not.toMatch(/a check before a step failed/)
    expect(JSON.parse(ctx.file()).payments[0].legs[0]).toMatchObject({ state: 'failed', stop: 'fee-not-covered' })
    // Nothing moved and the cause is what the person holds: no service is the fault, so no health row reads it, as for a leg that ended for its address.
    expect(ctx.runner.problems()).toEqual([])
  })

  it('does not tell a first leg that sent an allowance first that nothing was sent', async () => {
    const logs: string[] = []
    const executor = fakeExecutor('fake', { start: (input) => { input.sent?.('allowance'); throw new FeeNotCovered() } })
    const ctx = rig({ executors: [executor], logs })
    ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(logs.join('\n')).not.toContain('before anything was sent')
    expect(logs.join('\n')).toContain('after an earlier transaction of its first step was sent')
  })

  it('parks a later leg after the funds of the first moved, with words that say what was sent and what to do, lists it, and pays it once the person asks again', async () => {
    const logs: string[] = []
    let short = true
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call >= 2 && short) throw new FeeNotCovered() } })
    const ctx = rig({ executors: [executor], logs })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(2)
    const text = logs.join('\n')
    expect(text).toContain(FEE_NOT_COVERED_WORDS)
    expect(text).toContain('the network fee is paid in Ether')
    expect(text).toMatch(/step 2 of 2/)
    expect(text).toMatch(/the steps before it were sent/)
    expect(text).not.toContain('before anything was sent')
    // The payment waits where it is, its first leg done and the second asked again: nothing is ended, so the person can top up and go on.
    expect(JSON.parse(ctx.file()).payments[0].legs.map((leg: { state: string }) => leg.state)).toEqual(['done', 'awaiting-signature'])
    const item = ctx.runner.view().items[0]
    expect(item).toMatchObject({ status: 'waiting', actions: ['ask-again'], ifItStops: 'What the earlier steps delivered is in your own wallet.' })
    expect(item?.now).toMatch(/does not hold enough for its network fee, which is paid in Ether/)
    expect(item?.now).toMatch(/Add some Ether, or wait for the fee to fall, then use Ask again/)
    expect(ctx.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'fee-not-covered' }])

    short = false
    expect(ctx.runner.askAgain(item?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(ctx.runner.view().items).toEqual([])
  })

  it('still ends a refusal of another kind at a later leg as a failed check', async () => {
    const plain = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new LegError('refused', 'the price moved') } })] })
    plain.runner.begin(planOf(TWO))
    await plain.runner.settled()
    expect(JSON.parse(plain.file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'check-failed' })
  })
})
