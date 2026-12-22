import { chmodSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import type { PaymentRules } from '../../../payments/rules.js'
import { AddressHeldError, HELD_BY_REQUEST_WORDS, HELD_UNSENT_WORDS, LegError } from '../executors/executor.js'
import { closes, fakeExecutor, fakeFacilitator, legOf, NOW, PAYEE, planOf, rejects, SITE } from './payments-fixture.js'
import { rig, TWO } from './runner-rig.js'

/** A facilitator that holds what it prepared in memory alone, as an installed one does: a new one, as after a relaunch, holds nothing. */
function forgetful (deposit?: { readonly to: string, readonly sendBy: number }): ReturnType<typeof fakeFacilitator> {
  const facilitator = fakeFacilitator()
  const prepare = facilitator.prepare
  let holds = false
  return Object.assign(facilitator, {
    prepare: async (...args: Parameters<typeof prepare>) => { holds = true; return { ...await prepare(...args), ...(deposit === undefined ? {} : { deposit }) } },
    holds: () => holds
  })
}

describe('a payment that runs while the browser does', () => {
  it('asks leg 1 on the paying tab and leg 2 over the wallet\'s page once that tab is gone, and is paid', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 1) ctx.setLive(() => false) } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf(TWO))
    expect(begun.ok).toBe(true)
    await ctx.runner.settled()
    expect(executor.started.map((input) => input.payer)).toEqual([{ origin: SITE, sender: 7 }, { origin: SITE, background: true }])
    if (begun.ok) expect(await begun.outcome).toBe('paid')
    expect(ctx.runner.view().items).toEqual([])
    expect(ctx.runner.problems()).toEqual([])
  })

  it('gives the transaction of the last leg with the outcome, for the receipt, and none for a payment that did not complete', async () => {
    const paid = rig()
    const begun = paid.runner.begin(planOf(TWO))
    await paid.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(begun.ok && await begun.txid).toBe(`0x${'ab'.repeat(32)}`)

    const short = rig({ executors: [fakeExecutor('fake', { delivered: '24999999' })] })
    const stopped = short.runner.begin(planOf(TWO))
    await short.runner.settled()
    expect(stopped.ok && await stopped.outcome).toBe('failed')
    expect(stopped.ok && await stopped.txid).toBeUndefined()
  })

  it('writes the signed bytes to disk before the first send, and never signs the leg again after a restart', async () => {
    const seen: string[] = []
    const first = rig({ executors: [fakeExecutor('fake', { advance: (state) => { seen.push(first.file()); first.runner.stop(); return state } })] })
    first.runner.begin(planOf([legOf(true)]))
    await first.runner.settled()
    expect(seen).toHaveLength(1)
    expect(JSON.parse(seen[0] as string).payments[0].legs[0]).toMatchObject({ state: 'broadcast', held: { phase: 'signed', signedHex: '02f8aa' } })

    const after = fakeExecutor()
    const second = rig({ dir: first.dir, executors: [after] })
    second.runner.resume()
    await second.runner.settled()
    expect(after.started).toEqual([])
    expect(after.adopted).toHaveLength(1)
    expect(after.advanced[0]?.signedHex).toBe('02f8aa')
    expect(second.runner.view().items).toEqual([])
  })

  it('takes a later leg\'s input from what the earlier leg delivered and stops it when that is less than the leg needs', async () => {
    const executor = fakeExecutor('fake', { delivered: '24999999' })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.started).toHaveLength(1)
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: expect.stringContaining('delivered less') })
    expect(ctx.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'delivered-less' }])
  })

  it('prepares a later leg only when it reaches it, sending the facilitator its destination then', async () => {
    const ctx = rig()
    ctx.runner.begin(planOf(TWO, { details: [{ destination: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94' }, { destination: '0x2222222222222222222222222222222222222222', refund: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94' }] }))
    expect(ctx.facilitator.prepared).toEqual([])
    await ctx.runner.settled()
    expect(ctx.facilitator.prepared).toEqual([{ destination: '0x2222222222222222222222222222222222222222', refund: { kind: 'address', address: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94' } }])
  })

  it('quotes a leg again when its quote ran out while it waited, and asks the signature for the new one', async () => {
    const ctx = rig()
    ctx.runner.begin(planOf([legOf(false), legOf(true, 'fake', { expiresAt: NOW - 1 })]))
    await ctx.runner.settled()
    expect(ctx.facilitator.quotes).toEqual([{ from: legOf(true).from, to: legOf(true).to, amount: 25_000_000n }])
    expect(ctx.executors[0]?.started[1]?.leg.expiresAt).toBeGreaterThan(NOW)
  })

  it('stops a later leg that breaks a rule the person has now, without asking, and tells the facilitator\'s card', async () => {
    const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'never-custodial' }] }
    const ctx = rig({ rules })
    const begun = ctx.runner.begin(planOf([legOf(false), legOf(true, 'fake', { custody: 'custodial' })]))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(ctx.executors[0]?.started).toHaveLength(1)
    expect(ctx.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'rule-broken' }])
    expect(ctx.runner.view().items[0]?.ifItStops).toBe('What the earlier steps delivered is in your own wallet.')
  })

  it('stops a last leg the facilitator now prepares for less than was confirmed, without asking, and is not paid', async () => {
    const facilitator = fakeFacilitator({ prepare: async (leg, details) => ({ input: leg.input, output: leg.output - 1n, fee: leg.fee, target: details.destination }) })
    const ctx = rig({ facilitator })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(begun.ok && await begun.txid).toBeUndefined()
    expect(ctx.executors[0]?.started).toHaveLength(1)
    expect(ctx.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'pays-less' }])
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: a step would now pay out less than the payment needs.', ifItStops: 'What the earlier steps delivered is in your own wallet.' })
  })

  it('reads a payment that a later leg stopped after a relaunch, with the words it stopped with', async () => {
    const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'never-custodial' }] }
    const first = rig({ rules })
    first.runner.begin(planOf([legOf(false), legOf(true, 'fake', { custody: 'custodial' })]))
    await first.runner.settled()
    const second = rig({ dir: first.dir, rules })
    second.runner.resume()
    await second.runner.settled()
    expect(second.runner.view().items[0]).toMatchObject({ title: '25.00 USD to shop.eth', now: 'It stopped: a step now breaks a rule you set.', ifItStops: 'What the earlier steps delivered is in your own wallet.' })
    expect(second.runner.view().items).toHaveLength(1)
    expect(second.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'rule-broken' }])
  })

  it('lets a rule the person set aside for this payment stand', async () => {
    const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'never-custodial' }] }
    const ctx = rig({ rules })
    const begun = ctx.runner.begin(planOf([legOf(false), legOf(true, 'fake', { custody: 'custodial' })], { waived: ['never-custodial'] }))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
  })
})

describe('a run that ends at any step', () => {
  const WALK: Record<string, 'broadcast' | 'confirming' | 'done'> = { signed: 'broadcast', broadcast: 'confirming', confirming: 'done' }

  it.each([0, 1, 2, 3])('signs the leg once, whichever step the run stopped at (%i), and the next run finishes the payment', async (step) => {
    let calls = 0
    const first: ReturnType<typeof rig> = rig({
      executors: [fakeExecutor('fake', {
        start: () => { if (step === 0) first.runner.stop() },
        advance: (state) => {
          calls += 1
          if (calls === step) first.runner.stop()
          const phase = WALK[state.phase]
          return phase === undefined ? state : { ...state, phase, ...(phase === 'done' ? { delivered: state.expected.amount } : {}) }
        }
      })]
    })
    first.runner.begin(planOf([legOf(true)]))
    await first.runner.settled()

    const second = rig({ dir: first.dir })
    second.runner.resume()
    await second.runner.settled()
    expect(first.executors[0]?.started.length ?? 0).toBe(1)
    expect(second.executors[0]?.started).toEqual([])
    expect(second.runner.view().items).toEqual([])
    expect(JSON.parse(second.file()).payments).toEqual([])
  })
})

describe('the person\'s answers', () => {
  it('fails the payment when the person rejects a later leg, and says where the funds that moved are', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2) rejects() } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: you declined a step.', ifItStops: 'What the earlier steps delivered is in your own wallet.', actions: ['dismiss'] })
    expect(ctx.runner.problems()).toEqual([])
    expect(ctx.runner.dismiss(ctx.runner.view().items[0]?.id as string)).toBe(true)
    expect(ctx.runner.view().items).toEqual([])
  })

  it('ends a first leg that was rejected or closed with nothing moved and leaves no record', async () => {
    for (const answer of [rejects, closes]) {
      const executor = fakeExecutor('fake', { start: () => { answer() } })
      const ctx = rig({ executors: [executor] })
      const begun = ctx.runner.begin(planOf(TWO))
      await ctx.runner.settled()
      expect(begun.ok && await begun.outcome).toBe('failed')
      expect(ctx.runner.view().items).toEqual([])
      expect(JSON.parse(ctx.file()).payments).toEqual([])
    }
  })

  it('does not ask the first signature when the paying tab is gone', async () => {
    const ctx = rig({ live: () => false })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(ctx.executors[0]?.started).toEqual([])
  })

  it('leaves a later leg whose sheet was closed on the tab and over the wallet\'s page awaiting its signature, and asks again only when told', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2 || call === 3) closes() } })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(3)
    expect(ctx.runner.problems()).toMatchObject([{ reason: 'waiting-signature' }])
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', actions: ['ask-again'] })
    expect(JSON.parse(ctx.file()).payments[0].legs[1].state).toBe('awaiting-signature')

    executor.script = {}
    expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(4)
    expect(ctx.runner.view().items).toEqual([])
  })

  it('falls back to the wallet\'s page for a later leg when its tab left between the check and the sheet', async () => {
    let calls = 0
    const executor = fakeExecutor('fake', { start: (input) => { calls += 1; if (calls === 2 && input.payer.sender !== undefined) { ctx.setLive(() => false); closes() } } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(executor.started.map((input) => input.payer.sender === undefined)).toEqual([false, false, true])
    expect(begun.ok && await begun.outcome).toBe('paid')
  })
})

describe('a later leg whose sheet on the tab closed with no answer', () => {
  it('is asked over the wallet\'s page at once, so a page that cancels the sheet by navigating can neither park the payment nor ask its own request ahead of the leg', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2) closes() } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(executor.started.map((input) => input.payer)).toEqual([{ origin: SITE, sender: 7 }, { origin: SITE, sender: 7 }, { origin: SITE, background: true }])
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(ctx.runner.problems()).toEqual([])
  })

  it('is no reason to move the first leg: with its sheet on the tab closed nothing was sent, and the payment ends', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 1) closes() } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(1)
    expect(begun.ok && await begun.outcome).toBe('failed')
  })
})

describe('a later leg that waited for its signature', () => {
  /** A two-leg payment whose second leg's sheet was closed: it is parked, awaiting the signature, with the leg and amounts of that moment. */
  async function parked (plan = planOf(TWO), options: Parameters<typeof rig>[0] = {}) {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2 || call === 3) closes() } })
    const ctx = rig({ executors: [executor], ...options })
    const begun = ctx.runner.begin(plan)
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(3)
    expect(ctx.runner.problems()).toMatchObject([{ reason: 'waiting-signature' }])
    executor.script = {}
    return { ctx, executor, begun, id: ctx.runner.view().items[0]?.id as string }
  }

  it('is not signed through a facilitator the person has since switched off', async () => {
    const { ctx, executor, begun, id } = await parked()
    ctx.setFacilitatorOn(false)
    expect(ctx.runner.askAgain(id)).toBe(true)
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(3)
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(ctx.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'no-executor' }])
  })

  it('is judged again against the rules the person has now, and is not asked when one is broken', async () => {
    const { ctx, executor, id } = await parked(planOf([legOf(false), legOf(true, 'fake', { custody: 'custodial' })]))
    ctx.setRules({ ...NO_RULES, ethereum: [{ kind: 'never-custodial' }] })
    expect(ctx.runner.askAgain(id)).toBe(true)
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(3)
    expect(ctx.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'rule-broken' }])
  })

  it('is quoted and prepared again when its quote ran out while it waited, and the signature asked is for the new leg', async () => {
    const { ctx, executor, begun, id } = await parked(planOf([legOf(false), legOf(true, 'fake', { expiresAt: NOW + 300_000 })]))
    const asked = executor.started[1]?.leg.expiresAt as number
    expect(ctx.facilitator.prepared).toHaveLength(1)
    ctx.clock.at = asked + 1
    expect(ctx.runner.askAgain(id)).toBe(true)
    await ctx.runner.settled()
    expect(ctx.facilitator.quotes).toHaveLength(1)
    expect(ctx.facilitator.prepared).toHaveLength(2)
    expect(executor.started).toHaveLength(4)
    expect(executor.started[3]?.leg.expiresAt).toBeGreaterThan(asked)
    expect(begun.ok && await begun.outcome).toBe('paid')
  })

  it('is checked the same way at the next launch, where nothing has been asked yet', async () => {
    const first = await parked()
    first.ctx.runner.stop()
    const executor = fakeExecutor()
    const second = rig({ dir: first.ctx.dir, executors: [executor], facilitatorOff: true })
    second.runner.resume()
    await second.runner.settled()
    expect(executor.started).toEqual([])
    expect(second.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'no-executor' }])
  })

  it('is asked without a second look at the facilitator while its quote holds and the rules stand', async () => {
    const { ctx, executor, id } = await parked()
    const prepared = ctx.facilitator.prepared.length
    expect(ctx.runner.askAgain(id)).toBe(true)
    await ctx.runner.settled()
    expect(ctx.facilitator.prepared).toHaveLength(prepared)
    expect(ctx.facilitator.quotes).toEqual([])
    expect(executor.started).toHaveLength(4)
  })
})

describe('the deadline the site set', () => {
  const DEADLINE = NOW + 1_000_000

  it('ends a payment whose deadline passes after the first leg, asks no second signature and prepares nothing, and the funds stay in the wallet', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 1) ctx.clock.at = DEADLINE + 1 } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(begun.ok && await begun.txid).toBeUndefined()
    expect(executor.started).toHaveLength(1)
    expect(ctx.facilitator.prepared).toEqual([])
    expect(ctx.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'deadline-passed' }])
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: the deadline the site set for this payment passed.', ifItStops: 'What the earlier steps delivered is in your own wallet.' })
  })

  it('ends a leg whose sheet is still open when the deadline passes, so it is never signed', async () => {
    const fires: (() => void)[] = []
    const executor = fakeExecutor('fake', {
      start: async (_input, call, signal) => {
        if (call === 1) return
        const closed = new Promise<void>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new LegError('cancelled', 'sheet closed')) }) })
        ctx.clock.at = DEADLINE
        fires.forEach((fire) => { fire() })
        await closed
      }
    })
    const ctx = rig({ executors: [executor], after: (_ms, fire) => { fires.push(fire); return () => {} } })
    const begun = ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(ctx.runner.problems()).toMatchObject([{ reason: 'deadline-passed' }])
  })

  it('counts a deadline weeks away in turns its timer can hold, and wakes early without closing the sheet', async () => {
    const LATE = NOW + 57 * 86_400_000
    const delays: number[] = []
    const fires: (() => void)[] = []
    const open: boolean[] = []
    const executor = fakeExecutor('fake', {
      start: async (_input, _call, signal) => {
        // The timer a runtime clamps to one millisecond wakes at once: the clock has not moved, so the sheet stays open.
        fires.splice(0).forEach((fire) => { fire() })
        open.push(!signal.aborted)
        ctx.clock.at = LATE
        fires.splice(0).forEach((fire) => { fire() })
        open.push(!signal.aborted)
      }
    })
    const ctx = rig({ executors: [executor], after: (ms, fire) => { delays.push(ms); fires.push(fire); return () => {} } })
    ctx.runner.begin(planOf([legOf(true)], { deadlineAt: LATE }))
    await ctx.runner.settled()
    expect(Math.max(...delays)).toBeLessThanOrEqual(2_147_483_647)
    expect(delays.length).toBeGreaterThan(1)
    expect(open).toEqual([true, false])
  })

  it('pays a payment whose last leg is signed before the deadline', async () => {
    const ctx = rig()
    const begun = ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
  })

  it('asks nothing of a payment whose deadline had passed when its first leg came up, and leaves no record', async () => {
    const ctx = rig()
    const begun = ctx.runner.begin(planOf(TWO, { deadlineAt: NOW }))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(ctx.executors[0]?.started).toEqual([])
    expect(ctx.runner.view().items).toEqual([])
  })

  it('ends a leg that waited for its signature when the deadline passed meanwhile, without asking it again', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2 || call === 3) closes() } })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(3)
    executor.script = {}
    ctx.clock.at = DEADLINE
    expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(3)
    expect(ctx.runner.problems()).toMatchObject([{ reason: 'deadline-passed' }])
  })

  it('prepares a parked Lightning leg again when its quote ended, as any other', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2 || call === 3) closes() } })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf([legOf(false), legOf(true, 'fake', { mechanism: 'lightning' })]))
    await ctx.runner.settled()
    expect(ctx.facilitator.prepared).toHaveLength(1)
    executor.script = {}
    ctx.clock.at = NOW + 7_200_000
    const quote = ctx.facilitator.quote
    ctx.facilitator.quote = async (request) => (await quote(request)).map((leg) => ({ ...leg, expiresAt: ctx.clock.at + 600_000 }))
    expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(ctx.facilitator.prepared).toHaveLength(2)
    expect(executor.started).toHaveLength(4)
  })

  it.each(['transfer', 'lightning'] as const)('prepares a later %s leg again at a relaunch inside its quote, since its steps are gone, and asks it once', async (mechanism) => {
    const first = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call > 1) closes() } })], facilitator: forgetful() })
    first.runner.begin(planOf([legOf(false), legOf(true, 'fake', { mechanism })]))
    await first.runner.settled()
    expect(first.facilitator.prepared).toHaveLength(1)
    first.runner.stop()
    const executor = fakeExecutor()
    const second = rig({ dir: first.dir, executors: [executor], facilitator: forgetful() })
    second.clock.at = NOW + 60_000
    second.runner.resume()
    await second.runner.settled()
    expect(second.facilitator.prepared).toHaveLength(1)
    expect(executor.started).toHaveLength(1)
    expect(second.runner.view().items).toEqual([])
  })

  it('asks a later leg paid by a deposit as it was prepared while that deposit may still be sent, and prepares it again after', async () => {
    for (const [after, prepared] of [[60_000, 0], [3_600_000, 0], [7_200_000, 1]] as const) {
      const given = { to: PAYEE, sendBy: NOW + 7_000_000 }
      const first = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call > 1) closes() } })], facilitator: forgetful(given) })
      first.runner.begin(planOf([legOf(false), legOf(true, 'fake', { mechanism: 'lightning' })]))
      await first.runner.settled()
      first.runner.stop()
      const executor = fakeExecutor()
      const facilitator = forgetful(given)
      const second = rig({ dir: first.dir, executors: [executor], facilitator })
      second.clock.at = NOW + after
      const quote = facilitator.quote
      facilitator.quote = async (request) => (await quote(request)).map((leg) => ({ ...leg, expiresAt: NOW + after + 600_000 }))
      second.runner.resume()
      await second.runner.settled()
      expect(facilitator.prepared, String(after)).toHaveLength(prepared)
      expect(executor.started.map((input) => input.prepared.deposit)).toEqual([given])
    }
  })

  it('keeps the deadline in the file, so a relaunch after it asks nothing', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2 || call === 3) closes() } })
    const first = rig({ executors: [executor] })
    first.runner.begin(planOf(TWO, { deadlineAt: DEADLINE }))
    await first.runner.settled()
    expect(JSON.parse(first.file()).payments[0].deadlineAt).toBe(DEADLINE)
    first.runner.stop()
    const after = fakeExecutor()
    const second = rig({ dir: first.dir, executors: [after] })
    second.clock.at = DEADLINE + 1
    second.runner.resume()
    await second.runner.settled()
    expect(after.started).toEqual([])
    expect(second.runner.problems()).toMatchObject([{ reason: 'deadline-passed' }])
  })

  describe('bytes signed and not yet sent', () => {
    const gives = { abandon: (state: import('../executors/executor.js').LegState) => ({ ...state, phase: 'failed' as const, failure: 'the site stopped accepting the payment before it was sent' }) }

    it('are not sent once the deadline has passed when the network does not know them: the leg ends with nothing sent, and the payee is not paid late', async () => {
      const executor = fakeExecutor('fake', { ...gives, start: (_input, call) => { if (call === 1) ctx.clock.at = DEADLINE + 1 } })
      const ctx = rig({ executors: [executor] })
      const begun = ctx.runner.begin(planOf([legOf(true)], { deadlineAt: DEADLINE }))
      await ctx.runner.settled()
      expect(executor.abandoned).toHaveLength(1)
      expect(executor.advanced).toEqual([])
      expect(begun.ok && await begun.outcome).toBe('failed')
      expect(begun.ok && await begun.txid).toBeUndefined()
      expect(ctx.runner.problems()).toMatchObject([{ reason: 'deadline-passed' }])
      expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: the deadline the site set for this payment passed.' })
    })

    it('are not sent after a restart that crossed the deadline either', async () => {
      const first = rig({ executors: [fakeExecutor('fake', { advance: (state) => { first.runner.stop(); return state } })] })
      first.runner.begin(planOf([legOf(true)], { deadlineAt: DEADLINE }))
      await first.runner.settled()
      const after = fakeExecutor('fake', gives)
      const second = rig({ dir: first.dir, executors: [after] })
      second.clock.at = DEADLINE + 1
      second.runner.resume()
      await second.runner.settled()
      expect(after.advanced).toEqual([])
      expect(after.abandoned).toHaveLength(1)
      expect(second.runner.problems()).toMatchObject([{ reason: 'deadline-passed' }])
    })

    it('go on as bytes the network holds when it already knows them', async () => {
      const executor = fakeExecutor('fake', { abandon: (state) => state, start: (_input, call) => { if (call === 1) ctx.clock.at = DEADLINE + 1 } })
      const ctx = rig({ executors: [executor] })
      const begun = ctx.runner.begin(planOf([legOf(true)], { deadlineAt: DEADLINE }))
      await ctx.runner.settled()
      expect(begun.ok && await begun.outcome).toBe('paid')
      expect(executor.advanced.length).toBeGreaterThan(0)
    })

    it('wait, sending nothing, while the network cannot say whether it holds them', async () => {
      const executor = fakeExecutor('fake', { abandon: (state, call) => call < 3 ? undefined : gives.abandon(state), start: (_input, call) => { if (call === 1) ctx.clock.at = DEADLINE + 1 } })
      const ctx = rig({ executors: [executor] })
      ctx.runner.begin(planOf([legOf(true)], { deadlineAt: DEADLINE }))
      await ctx.runner.settled()
      expect(executor.abandoned).toHaveLength(3)
      expect(executor.advanced).toEqual([])
      expect(ctx.runner.problems()).toMatchObject([{ reason: 'deadline-passed' }])
    })

    it('are sent before the deadline as ever, and bytes already sent are not asked about', async () => {
      const executor = fakeExecutor('fake', gives)
      const ctx = rig({ executors: [executor] })
      const begun = ctx.runner.begin(planOf([legOf(true)], { deadlineAt: DEADLINE }))
      await ctx.runner.settled()
      expect(begun.ok && await begun.outcome).toBe('paid')
      expect(executor.abandoned).toEqual([])
    })
  })

  it('does not end a refund that is due after the deadline', async () => {
    const locks = { advance: (state: import('../executors/executor.js').LegState) => state.phase === 'signed' ? { ...state, phase: 'broadcast' as const } : { ...state, phase: 'refund-pending' as const, refundAfterBlock: 870_123 } }
    const executor = fakeExecutor('fake', { ...locks, start: () => { ctx.clock.at = DEADLINE + 1 } })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf([legOf(true)], { deadlineAt: DEADLINE }))
    await ctx.runner.settled()
    expect(executor.refunds).toHaveLength(1)
  })
})

describe('a refund', () => {
  const locks = { advance: (state: import('../executors/executor.js').LegState) => state.phase === 'signed' ? { ...state, phase: 'broadcast' as const } : { ...state, phase: 'refund-pending' as const, refundAfterBlock: 870_123 } }

  it('is asked of the person; a no leaves it due, never starts the leg again, and is asked again at the next launch', async () => {
    const first = fakeExecutor('fake', { ...locks, refund: () => rejects() })
    const ctx = rig({ executors: [first] })
    ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(first.refunds).toHaveLength(1)
    expect(first.started).toHaveLength(1)
    expect(ctx.runner.problems()).toMatchObject([{ reason: 'waiting-refund' }])
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', now: 'Now: your refund is waiting for your signature', ifItStops: 'If it stops: refund after block 870123', actions: ['ask-again'] })
    expect(JSON.parse(ctx.file()).payments[0].legs[0].state).toBe('refund-pending')

    const next = fakeExecutor('fake', locks)
    const relaunched = rig({ dir: ctx.dir, executors: [next] })
    relaunched.runner.resume()
    await relaunched.runner.settled()
    expect(next.refunds).toHaveLength(1)
    expect(next.started).toEqual([])
    expect(next.advanced).toEqual([])
    expect(relaunched.runner.view().items[0]?.legs[0]?.icon).toBe('refunded')
    expect(relaunched.runner.view().items[0]).toMatchObject({ status: 'stopped', actions: ['dismiss'] })
  })

  it('is tried again when the wallet could not be asked yet, with no answer of the person\'s, and ends refunded without an Ask again', async () => {
    const executor = fakeExecutor('fake', { ...locks, refund: (state, call) => {
      if (call < 3) throw new LegError('unavailable', 'the wallet could not ask for the signature')
      return { ...state, phase: 'refunded' as const }
    } })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(executor.refunds).toHaveLength(3)
    expect(executor.started).toHaveLength(1)
    expect(ctx.runner.problems()).toEqual([])
    expect(ctx.runner.view().items[0]?.legs[0]?.icon).toBe('refunded')
  })

  it('is tried again when the failure is no leg error either, and waits for the person\'s Ask again once the tries are used', async () => {
    const executor = fakeExecutor('fake', { ...locks, refund: () => { throw new Error('the Account is not there yet') } })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(executor.refunds).toHaveLength(6)
    expect(ctx.runner.problems()).toMatchObject([{ reason: 'waiting-refund' }])
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', actions: ['ask-again'] })
  })

  it('is not tried again after the person closed its sheet', async () => {
    const executor = fakeExecutor('fake', { ...locks, refund: () => closes() })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(executor.refunds).toHaveLength(1)
    expect(ctx.runner.problems()).toMatchObject([{ reason: 'waiting-refund' }])
  })

  it('is done by the executor\'s refund step when the person agrees, and the payment ends refunded', async () => {
    const executor = fakeExecutor('fake', locks)
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.refunds).toHaveLength(1)
    expect(executor.started).toHaveLength(1)
  })
})

describe('what is allowed in', () => {
  it('takes only a route that was confirmed, under a cap, and never in a private session', () => {
    const ctx = rig()
    expect(ctx.runner.begin({ payer: { origin: SITE, sender: 1 }, legs: TWO, details: [], first: planOf(TWO).first, unit: { symbol: 'USD', decimals: 2 }, amount: '1', waived: [] } as never)).toEqual({ ok: false, reason: 'not-confirmed' })
    const full = rig({ executors: [fakeExecutor('fake', { start: async () => { await new Promise(() => {}) } })] })
    for (let at = 0; at < 4; at++) expect(full.runner.begin(planOf(TWO)).ok).toBe(true)
    expect(full.runner.begin(planOf(TWO))).toEqual({ ok: false, reason: 'busy' })
    const quiet = rig({ privateSession: true })
    expect(quiet.runner.begin(planOf(TWO))).toEqual({ ok: false, reason: 'private' })
    expect(() => quiet.file()).toThrow()
  })

  it('refuses a leg of a facilitator with no executor, a leg count out of range and a route without the tab that paid', () => {
    const ctx = rig()
    expect(ctx.runner.begin(planOf([legOf(true, 'other')]))).toEqual({ ok: false, reason: 'no-executor' })
    expect(ctx.runner.begin({ ...planOf(TWO), legs: [], details: [] })).toEqual({ ok: false, reason: 'invalid' })
    expect(ctx.runner.begin(planOf(TWO, { payer: { origin: SITE } }))).toEqual({ ok: false, reason: 'invalid' })
    expect(ctx.runner.begin(planOf(TWO, { amount: 'twenty' }))).toEqual({ ok: false, reason: 'invalid' })
  })
})

describe('a payment whose address another payment holds unsent', () => {
  it('ends a first leg with a reason of its own, says why in the log, does not try it again, and keeps the record that tells the person', async () => {
    const logs: string[] = []
    const executor = fakeExecutor('fake', { start: () => { throw new AddressHeldError() } })
    const ctx = rig({ executors: [executor], logs })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.started).toHaveLength(1)
    expect(logs.join('\n')).toContain(HELD_UNSENT_WORDS)
    // The payment did not begin and the person is told in the panel: a payment waiting for another is no fault of any service, so no health row reads it.
    expect(ctx.runner.problems()).toEqual([])
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: expect.stringContaining('another payment from the same address'), ifItStops: 'Nothing was sent.', actions: ['dismiss'] })
    expect(JSON.parse(ctx.file()).payments[0].legs[0]).toMatchObject({ state: 'failed', stop: 'address-held' })
    expect(ctx.runner.dismiss(ctx.runner.view().items[0]?.id as string)).toBe(true)
    expect(ctx.runner.view().items).toEqual([])
  })

  it('ends a first leg told at once of a request of a site that waits for the person, names the site in the panel and no site in the log, and leaves nothing to let go of', async () => {
    const logs: string[] = []
    const executor = fakeExecutor('fake', { start: () => { throw new AddressHeldError(undefined, { origin: SITE, elsewhere: true }) } })
    const ctx = rig({ executors: [executor], logs })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.started).toHaveLength(1)
    expect(logs.join('\n')).toContain(`${HELD_BY_REQUEST_WORDS}, in another tab`)
    expect(logs.join('\n')).not.toContain(new URL(SITE).hostname)
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', now: expect.stringContaining(`a request from ${new URL(SITE).hostname} was waiting for your answer in another tab`), ifItStops: 'Nothing was sent.', actions: ['dismiss'] })
    expect(JSON.parse(ctx.file()).payments[0].legs[0]).toMatchObject({ state: 'failed', stop: 'address-held' })
  })

  it('parks a later leg told of such a request with the site named, and forgets the request when the person asks again and the leg goes on', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2) throw new AddressHeldError(undefined, { origin: SITE, elsewhere: false }) } })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', now: expect.stringContaining(`a request from ${new URL(SITE).hostname} was waiting for your answer, so this step did not begin`) })
    const id = ctx.runner.view().items[0]?.id as string
    expect(ctx.runner.askAgain(id)).toBe(true)
    await ctx.runner.settled()
    expect(ctx.runner.view().items.filter((item) => item.now.includes('was waiting for your answer'))).toEqual([])
  })

  it('words a leg that waits for the address as a wait for an earlier payment, not as a request for a signature', async () => {
    let finish: () => void = () => {}
    let words: string | undefined
    const executor = fakeExecutor('fake', {
      start: async (input) => {
        input.waiting?.(true)
        words = ctx.runner.view().items[0]?.now
        await new Promise<void>((resolve) => { finish = resolve })
        input.waiting?.(false)
      }
    })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf([legOf(true)]))
    await Promise.resolve()
    await Promise.resolve()
    expect(words).toBe('Now: waiting for an earlier payment from this address to go through')
    expect(ctx.runner.view().items[0]?.legs[0]?.icon).toBe('waiting')
    finish()
    await ctx.runner.settled()
    expect(ctx.runner.view().items).toEqual([])
  })

  it('parks a later leg with that reason, in the words of the panel, until the person asks again', async () => {
    const logs: string[] = []
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2) throw new AddressHeldError() } })
    const ctx = rig({ executors: [executor], logs })
    ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(2)
    expect(logs.join('\n')).toContain(HELD_UNSENT_WORDS)
    expect(ctx.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'address-held' }])
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', now: expect.stringContaining('another payment from the same address') })
  })
})

describe('a leg that sent a transaction of its own before it ended', () => {
  const sends = (step: 'allowance' | 'step' = 'allowance') => (input: { sent?: (step: 'allowance' | 'step') => boolean }): void => { input.sent?.(step) }

  it('keeps its record and says what was sent when an attempt sent an allowance and the network did not answer, and does not begin the leg a second time, whatever the address does', async () => {
    const executor = fakeExecutor('fake', {
      start: (input, call) => {
        if (call > 1) throw new AddressHeldError()
        sends()(input)
        throw new LegError('unavailable', 'the allowance was not mined')
      }
    })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.started).toHaveLength(1)
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', ifItStops: expect.stringMatching(/An allowance may have been sent/) })
    expect(ctx.runner.view().items[0]?.ifItStops).not.toMatch(/Nothing was sent/)
    expect(JSON.parse(ctx.file()).payments[0].legs[0]).toMatchObject({ state: 'failed', stop: 'network-failed', sent: 'allowance' })
  })

  it.each([
    ['declined', (): never => { throw new LegError('declined', 'no') }, 'rejected'],
    ['refused', (): never => { throw new LegError('refused', 'the price moved') }, 'check-failed'],
    ['unavailable', (): never => { throw new LegError('unavailable', 'the network did not answer') }, 'network-failed']
  ] as const)('keeps its record, and says what was sent, when the swap was %s after an allowance went out', async (_name, fail, stop) => {
    const executor = fakeExecutor('fake', { start: (input) => { sends()(input); fail() } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'stopped', ifItStops: expect.stringMatching(/An allowance may have been sent, and the payment itself was not/) })
    expect(JSON.parse(ctx.file()).payments[0].legs[0]).toMatchObject({ state: 'failed', stop, sent: 'allowance' })
    expect(ctx.runner.dismiss(ctx.runner.view().items[0]?.id as string)).toBe(true)
  })

  it('leaves no record for a leg that sent nothing, as before', async () => {
    const ctx = rig({ executors: [fakeExecutor('fake', { start: rejects })] })
    ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(ctx.runner.view().items).toEqual([])
  })

  it('names an earlier transaction of an installed facilitator\'s steps on the leg while its last signature is awaited, which is not a leg that moved nothing', async () => {
    let words: string | undefined
    const executor = fakeExecutor('fake', { start: (input, call) => { if (call >= 2) { sends('step')(input); words = ctx.runner.view().items[0]?.ifItStops } } })
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf(TWO))
    await ctx.runner.settled()
    expect(words).toMatch(/an earlier transaction may have been sent for this step/)
  })

  it('keeps the record at the next launch of a payment that never had its signature but sent an allowance, ended and saying so, and drops one that sent nothing', async () => {
    const first = rig({ executors: [fakeExecutor('fake', { start: (input) => { sends()(input); first.runner.stop(); throw new LegError('cancelled', 'closed') } })] })
    first.runner.begin(planOf([legOf(true)]))
    await first.runner.settled()
    expect(JSON.parse(first.file()).payments[0].legs[0]).toMatchObject({ state: 'awaiting-signature', sent: 'allowance' })

    const after = fakeExecutor()
    const second = rig({ dir: first.dir, executors: [after] })
    second.runner.resume()
    await second.runner.settled()
    expect(after.started).toEqual([])
    expect(second.runner.view().items[0]).toMatchObject({ status: 'stopped', ifItStops: expect.stringMatching(/An allowance may have been sent/) })

    const bare = rig({ executors: [fakeExecutor('fake', { start: () => { bare.runner.stop(); throw new LegError('cancelled', 'closed') } })] })
    bare.runner.begin(planOf([legOf(true)]))
    await bare.runner.settled()
    const reopened = rig({ dir: bare.dir, executors: [fakeExecutor()] })
    reopened.runner.resume()
    await reopened.runner.settled()
    expect(reopened.runner.view().items).toEqual([])
  })
})

describe('what the health row reads of a payment that waits for an address', () => {
  it('lists a later leg that is parked for the address and not a first leg that ended for it', async () => {
    const first = rig({ executors: [fakeExecutor('fake', { start: () => { throw new AddressHeldError() } })] })
    first.runner.begin(planOf(TWO))
    await first.runner.settled()
    expect(first.runner.problems()).toEqual([])

    const later = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call === 2) throw new AddressHeldError() } })] })
    later.runner.begin(planOf(TWO))
    await later.runner.settled()
    expect(later.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'address-held' }])
  })
})

describe('a signed leg the runner ends without a step of its own', () => {
  it('lets the executor go of it when its bytes could not be saved, so nothing it kept for the leg outlives it', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const executor = fakeExecutor('fake')
    const ctx = rig({ executors: [executor] })
    executor.script.start = () => { chmodSync(ctx.dir, 0o500) }
    try {
      const begun = ctx.runner.begin(planOf([legOf(true)]))
      await ctx.runner.settled()
      expect(begun.ok && await begun.outcome).toBe('failed')
    } finally { chmodSync(ctx.dir, 0o700) }
    expect(executor.advanced).toEqual([])
    expect(executor.released).toHaveLength(1)
    expect(executor.released[0]).toMatchObject({ phase: 'signed' })
  })

  it('lets the executor go of it when a step refuses it', async () => {
    const executor = fakeExecutor('fake', { advance: () => { throw new LegError('refused', 'the network is not the one that was confirmed') } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.released).toHaveLength(1)
  })

  it('does not let go of a leg that goes on, or that a step could not read', async () => {
    const walk: Record<string, 'broadcast' | 'confirming' | 'done'> = { signed: 'broadcast', broadcast: 'confirming', confirming: 'done' }
    const executor = fakeExecutor('fake', {
      advance: (state, call) => {
        if (call === 1) throw new LegError('unavailable', 'no answer')
        const phase = walk[state.phase]
        return phase === undefined ? state : { ...state, phase, ...(phase === 'done' ? { delivered: state.expected.amount } : {}) }
      }
    })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(executor.released).toEqual([])
  })
})
