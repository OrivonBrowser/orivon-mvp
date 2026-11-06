// The tab a payment was paid on while a step of it waits for its network fee: the real runner and the real sheet, over fakes of the executors, the facilitators and the shell.
import { describe, expect, it } from 'vitest'
import { FeeNotCovered } from '../executors/executor.js'
import { asked, ETH, hop, setup } from './ask-payment-rig.js'
import type { Opened } from './ask-payment-rig.js'
import { fakeExecutor, fakeFacilitator } from './payments-fixture.js'
import { rig } from './runner-rig.js'

const DURATION = { expected: 60, worst: 600 }

/** A payment of two steps, ETH into DAI and DAI into the payee's USDC, paid on the sheet; the second step finds the fee short until `cover` is called. */
async function paidWithShortFee () {
  let short = true
  const first = hop('hop-a', 'ETH', 'DAI', DURATION)
  const second = hop('hop-b', 'DAI', 'USDC', DURATION)
  const ctx = rig({ executors: [fakeExecutor('hop-a'), fakeExecutor('hop-b', { start: () => { if (short) throw new FeeNotCovered() } })], facilitator: fakeFacilitator(second) })
  const made = setup({ held: [{ asset: ETH, balance: 10n ** 18n }], only: () => [first, second], runner: ctx.runner, exclusiveHold: true })
  const { result, pay } = await asked(made)
  ;(made.opens[0] as Opened).payment.pay(pay)
  made.opens[0]?.answer('confirm')
  expect(await result).toMatchObject({ kind: 'confirmed' })
  await ctx.runner.settled()
  return { ctx, made, cover: () => { short = false } }
}

describe('the tab of a payment that waits for its network fee', () => {
  it('is free while the step waits: the page\'s next request is shown, and a second payment can be asked on it', async () => {
    const { ctx, made } = await paidWithShortFee()
    expect(ctx.runner.view().items[0]).toMatchObject({ status: 'waiting', actions: ['ask-again'] })
    expect(ctx.runner.view().items[0]?.legs.map((leg) => leg.icon)).toEqual(['done', 'waiting'])
    expect(made.holds.map((hold) => hold.released)).toEqual([1])
    const second = made.shown()
    await made.until(() => made.opens.length > 1)
    expect(made.opens).toHaveLength(2)
    made.opens[1]?.answer('reject')
    await second
  })

  it('is held again when the person asks again, so the page cannot slip a request in before the step\'s signature, and ends with the payment', async () => {
    const { ctx, made, cover } = await paidWithShortFee()
    expect(made.holds.map((hold) => hold.released)).toEqual([1])
    cover()
    expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true)
    expect(made.holds).toHaveLength(2)
    expect(made.holds[1]?.released).toBe(0)
    await ctx.runner.settled()
    expect(ctx.runner.view().items).toEqual([])
    expect(made.holds[1]?.released).toBe(1)
  })

  it('is not taken again over a tab another payment holds, and the step is still asked', async () => {
    const { ctx, made, cover } = await paidWithShortFee()
    const second = made.shown()
    await made.until(() => made.opens.length > 1)
    cover()
    ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)
    await ctx.runner.settled()
    expect(ctx.runner.view().items).toEqual([])
    expect(made.holds).toHaveLength(2)
    made.opens[1]?.answer('reject')
    await second
    expect(made.holds[1]?.released).toBe(1)
  })
})
