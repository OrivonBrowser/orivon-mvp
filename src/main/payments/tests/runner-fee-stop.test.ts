import { describe, expect, it } from 'vitest'
import { FEE_NOT_COVERED_WORDS, FEE_TOO_HIGH_WORDS, FEE_UNREADABLE_WORDS, FeeNotCovered, FeeOutOfBounds, INPUT_SHORT_WORDS, LegError } from '../executors/executor.js'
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
    // No service did anything: the card tells the person, and no facilitator is listed as stuck.
    expect(ctx.runner.problems()).toEqual([])

    short = false
    expect(ctx.runner.askAgain(item?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(ctx.runner.view().items).toEqual([])
  })

  it.each([
    ['short of the fee', () => new FeeNotCovered(), 'fee-not-covered'],
    ['short of the asset it pays', () => new FeeNotCovered('input'), 'fee-not-covered'],
    ['finding the fee above what Orivon pays', () => new FeeOutOfBounds('too-high'), 'check-failed']
  ] as const)('ends a later leg that sent a step ahead of its own when it finds itself %s, since asking again would end it, and says what was sent', async (_name, error, stop) => {
    const logs: string[] = []
    const executor = fakeExecutor('fake', { start: (input, call) => { if (call >= 2) { input.sent?.('allowance'); throw error() } } })
    const ctx = rig({ executors: [executor], logs })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(JSON.parse(ctx.file()).payments[0].legs.map((leg: { state: string }) => leg.state)).toEqual(['done', 'failed'])
    expect(JSON.parse(ctx.file()).payments[0].legs[1]).toMatchObject({ stop, sent: 'allowance' })
    const item = ctx.runner.view().items[0]
    expect(item).toMatchObject({ status: 'stopped', actions: ['dismiss'] })
    expect(item?.ifItStops).toContain('An allowance may have been sent')
    expect(ctx.runner.askAgain(item?.id as string)).toBe(false)
    expect(logs.join('\n')).toContain('after an earlier transaction of step 2 was sent')
    expect(logs.join('\n')).not.toContain('of its first step')
    expect(executor.started).toHaveLength(2)
  })

  it('still ends a refusal that has nothing to do with the fee at a later leg as a failed check', async () => {
    const plain = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2) throw new LegError('refused', 'the amounts of the leg do not match') } })] })
    plain.runner.begin(planOf(TWO))
    await plain.runner.settled()
    expect(JSON.parse(plain.file()).payments[0].legs[1]).toMatchObject({ state: 'failed', stop: 'check-failed' })
  })

  it('parks a later leg that is short of the asset it pays, not of Ether, with words that name that asset', async () => {
    const logs: string[] = []
    let short = true
    const ctx = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call >= 2 && short) throw new FeeNotCovered('input') } })], logs })
    ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    const item = ctx.runner.view().items[0]
    expect(item).toMatchObject({ status: 'waiting', actions: ['ask-again'] })
    expect(item?.now).toBe('Now: a step is waiting because the paying address does not hold enough USDC (Ethereum) for it. Add some USDC (Ethereum), then use Ask again.')
    expect(item?.now).not.toMatch(/\bEther\b/)
    expect(logs.join('\n')).toContain(INPUT_SHORT_WORDS)
    expect(logs.join('\n')).not.toContain('the network fee is paid in')
    short = false
    expect(ctx.runner.askAgain(item?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(ctx.runner.view().items).toEqual([])
  })
})

describe('a payment whose network fee cannot be read, or is above what Orivon pays, when its turn comes', () => {
  const CASES = [
    ['unreadable', FEE_UNREADABLE_WORDS, 'Now: a step is waiting because its network fee, which is paid in Ether, could not be read. Use Ask again to try again.'],
    ['too-high', FEE_TOO_HIGH_WORDS, 'Now: a step is waiting because the network asks a fee, paid in Ether, above what Orivon pays or this payment was planned with. Wait for the fee to fall, then use Ask again.']
  ] as const

  it.each(CASES)('parks a later leg that finds the fee %s, says which in words of its own, logs constant words, and pays it when asked again', async (problem, reason, words) => {
    const logs: string[] = []
    let blocked = true
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call >= 2 && blocked) throw new FeeOutOfBounds(problem) } })
    const ctx = rig({ executors: [executor], logs })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(JSON.parse(ctx.file()).payments[0].legs.map((leg: { state: string }) => leg.state)).toEqual(['done', 'awaiting-signature'])
    const item = ctx.runner.view().items[0]
    expect(item).toMatchObject({ status: 'waiting', now: words, actions: ['ask-again'], ifItStops: 'What the earlier steps delivered is in your own wallet.' })
    expect(item?.legs.map((leg) => leg.icon)).toEqual(['done', 'waiting'])
    expect(logs).toEqual([`[payments] payment ${begun.ok ? begun.id : ''}: step 2 of 2 stopped and waits: ${reason}; the steps before it were sent and what they delivered is at the paying address; the network fee is paid in Ether`])
    expect(ctx.runner.problems()).toEqual([])
    blocked = false
    expect(ctx.runner.askAgain(item?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(executor.started).toHaveLength(3)
  })

  it.each(CASES)('ends a first leg that finds the fee %s as a failed check, before anything was sent, and logs it', async (problem, reason) => {
    const logs: string[] = []
    const executor = fakeExecutor('fake', { start: () => { throw new FeeOutOfBounds(problem) } })
    const ctx = rig({ executors: [executor], logs })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.started).toHaveLength(1)
    expect(logs).toEqual([`[payments] payment ${begun.ok ? begun.id : ''}: a payment stopped before anything was sent: ${reason}; the network fee is paid in Ether`])
    // Nothing moved: the payment leaves no record and no row of health.
    expect(ctx.runner.view().items).toEqual([])
    expect(ctx.runner.problems()).toEqual([])
  })
})
