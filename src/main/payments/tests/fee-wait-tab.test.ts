// The tab a payment was paid on while a step of it waits for its network fee: the real runner and the real sheet, over fakes of the executors, the facilitators and the shell.
import { describe, expect, it } from 'vitest'
import { FeeNotCovered } from '../executors/executor.js'
import type { LegState } from '../executors/executor.js'
import { asked, ETH, hop, setup } from './ask-payment-rig.js'
import type { Opened } from './ask-payment-rig.js'
import { fakeExecutor, fakeFacilitator } from './payments-fixture.js'
import { rig } from './runner-rig.js'

const DURATION = { expected: 60, worst: 600 }
const WALK = { signed: 'broadcast', broadcast: 'confirming', confirming: 'done' } as const

/** What a test shuts to keep a step where it is: the signature of the second step, and a first step that is sent and not yet shown by the network. */
interface Gates { signing?: Promise<void> | undefined, polling?: Promise<void> | undefined }
const opening = (): { gate: Promise<void>, open: () => void } => {
  let open: () => void = () => {}
  return { gate: new Promise<void>((resolve) => { open = resolve }), open }
}

/** A payment of two steps, ETH into DAI and DAI into the payee's USDC, paid on the sheet; the second step finds the fee short until `cover` is called. */
async function paidWithShortFee () {
  let short = true
  const gates: Gates = {}
  const first = hop('hop-a', 'ETH', 'DAI', DURATION)
  const second = hop('hop-b', 'DAI', 'USDC', DURATION)
  const advance = (state: LegState): LegState => {
    if (gates.polling !== undefined && state.phase === 'signed') return state
    const phase = WALK[state.phase as keyof typeof WALK]
    return phase === undefined ? state : { ...state, phase, ...(phase === 'done' ? { delivered: state.expected.amount } : {}) }
  }
  const ctx = rig({
    delay: async () => { await gates.polling },
    executors: [fakeExecutor('hop-a', { advance }), fakeExecutor('hop-b', { start: () => { if (short) throw new FeeNotCovered(); return gates.signing } })],
    facilitator: fakeFacilitator(second)
  })
  const made = setup({ held: [{ asset: ETH, balance: 10n ** 18n }], only: () => [first, second], runner: ctx.runner, exclusiveHold: true })
  const { result, pay } = await asked(made)
  ;(made.opens[0] as Opened).payment.pay(pay)
  made.opens[0]?.answer('confirm')
  expect(await result).toMatchObject({ kind: 'confirmed' })
  await ctx.runner.settled()
  return { ctx, made, gates, cover: () => { short = false } }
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

  it('is not taken again once the tab is on another site, so that site\'s requests are not held behind the step', async () => {
    const { ctx, made, cover } = await paidWithShortFee()
    made.state.stillOn = false
    cover()
    expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(ctx.runner.view().items).toEqual([])
    expect(made.holds).toHaveLength(1)
  })
})

describe('the step words of a tab that two payments used', () => {
  it('a payment asked again while another holds the tab is not labelled with a step of the other', async () => {
    const { ctx, made, gates, cover } = await paidWithShortFee()
    const waiting = ctx.runner.view().items[0]?.id as string
    const iconOf = (id: string, leg: number): string | undefined => ctx.runner.view().items.find((item) => item.id === id)?.legs[leg]?.icon
    // The page asks a second payment on the tab and it is paid: its first step is sent and not yet shown by the network, so no signature of it is asked now.
    const polling = opening()
    gates.polling = polling.gate
    const second = made.shown()
    await made.until(() => made.opens.length > 1)
    ;(made.opens[1] as Opened).payment.pay(made.bodyOf(1).routes.find((row) => row.broken === undefined)?.id as string)
    made.opens[1]?.answer('confirm')
    expect(await second).toMatchObject({ kind: 'confirmed' })
    const other = ctx.runner.view().items.find((item) => item.id !== waiting)?.id as string
    await made.until(() => iconOf(other, 0) === 'sending')
    expect(iconOf(other, 0)).toBe('sending')
    // The person asks the first payment again: the tab is the second payment's, and the signature of its second step is asked over it.
    const signing = opening()
    gates.signing = signing.gate
    cover()
    ctx.runner.askAgain(waiting)
    await made.until(() => iconOf(waiting, 1) === 'asking')
    expect(iconOf(waiting, 1)).toBe('asking')
    expect(made.holds).toHaveLength(2)
    expect(made.holds[1]?.released).toBe(0)
    expect(made.holds[1]?.stepWords()).toBeUndefined()
    signing.open()
    polling.open()
    gates.polling = undefined
    await ctx.runner.settled()
    expect(ctx.runner.view().items).toEqual([])
  })

  it('a payment asked for its own signature is labelled with its own step', async () => {
    const { ctx, made, gates, cover } = await paidWithShortFee()
    const signing = opening()
    gates.signing = signing.gate
    cover()
    ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)
    await made.until(() => ctx.runner.view().items[0]?.legs[1]?.icon === 'asking')
    expect(made.holds[1]?.stepWords()).toMatch(/^Step 2 of 2/)
    signing.open()
    await ctx.runner.settled()
  })
})
