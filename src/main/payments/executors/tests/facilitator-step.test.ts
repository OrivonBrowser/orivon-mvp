import { describe, expect, it } from 'vitest'
import { createTakeLegKey, holdsLegKey } from '../../leg-key.js'
import { FRESH, KEY, lockHeld, OTHER_KEY, portsOf, stepDeps, world, PAYING } from '../../tests/step-rig.js'
import { createLaterStep, FALLBACK_STEP_RATE, MAX_STEP_RATE } from '../facilitator-step.js'
import type { LegState } from '../executor.js'
import { LegError, RefundAccountError } from '../executor.js'

const PAYER = { origin: 'https://shop.eth', sender: 7 }
const none = new AbortController().signal
const due = (over: Partial<LegState> = {}): LegState => lockHeld({ phase: 'refund-pending', ...over })

describe('the later step', () => {
  it('is refused for a leg with none due, and for a leg with no key and note', async () => {
    const step = createLaterStep(stepDeps(world()))
    await expect(step(lockHeld(), PAYER, none)).rejects.toMatchObject({ kind: 'refused' })
    const { keep: _keep, ...bare } = due()
    await expect(step(bare, PAYER, none)).rejects.toMatchObject({ kind: 'refused' })
  })

  it('signs nothing when the facilitator was paid after all', async () => {
    const w = world()
    const step = createLaterStep(stepDeps(w, { recheck: async (state) => ({ ...state, phase: 'done' }) }))
    expect((await step(due(), PAYER, none)).phase).toBe('done')
    expect(w.calls.signed).toEqual([])
    expect(w.calls.fresh).toBe(0)
  })

  it('takes the end another spend of the coins gave, once no node shows the signed step', async () => {
    const w = world()
    w.seen = null
    const step = createLaterStep(stepDeps(w, { recheck: async (state) => state.step === undefined ? undefined : { ...state, phase: 'done' } }))
    const signed = await step(due({ payTo: FRESH }), PAYER, none)
    expect((await step(signed, PAYER, none)).phase).toBe('done')
    expect(w.calls.signed).toHaveLength(1)
  })

  it('sends the signed bytes as a transaction of the leg\'s coin for the site that is paid, and goes on whatever the send came to', async () => {
    for (const answer of ['sent', 'refused', 'unknown', 'unsent'] as const) {
      const out: unknown[] = []
      const state = due({ step: { hex: '02', txid: 'aa'.repeat(32), ends: 'returned' } })
      expect(await createLaterStep(stepDeps(world(), { send: async (transaction) => { out.push(transaction); return answer } }))(state, PAYER, none)).toBe(state)
      expect(out).toEqual([{ code: 'BTC_0_1', raw: '02', payer: state.payer }])
    }
  })

  it('leaves a leg whose mined step was to pay out to what the facilitator is then judged by, and never calls it paid itself', async () => {
    const w = world()
    const state = due({ step: { hex: '02', txid: 'aa'.repeat(32), ends: 'sent' } })
    expect(await createLaterStep(stepDeps(w))(state, PAYER, none)).toBe(state)
    let judged: LegState | undefined
    const asked: LegState[] = []
    const step = createLaterStep(stepDeps(w, { recheck: async (leg) => { asked.push(leg); return judged } }))
    expect(await step(state, PAYER, none)).toBe(state)
    judged = { ...state, phase: 'done', delivered: '24000000' }
    expect(await step(state, PAYER, none)).toBe(judged)
    expect(asked).toEqual([state, state])
  })

  it('refuses a step the wallet cannot be asked to sign', async () => {
    for (const answer of [undefined, { kind: 'calls' }, { kind: 'spend', standard: 'ETH_0_1', psbt: new Uint8Array([1]), ends: 'sent' }, { kind: 'spend', standard: 'BTC_0_1', psbt: new Uint8Array(10_001), ends: 'sent' }, { kind: 'spend', standard: 'BTC_0_1', psbt: new Uint8Array([1]), ends: 'lost' }]) {
      const w = world()
      const step = createLaterStep(stepDeps(w, { next: async () => answer }))
      await expect(step(due({ payTo: FRESH }), PAYER, none)).rejects.toMatchObject({ kind: 'refused' })
      expect(w.calls.signed).toEqual([])
    }
  })

  it('pays at least one and at most the highest rate, and the fallback rate with no estimate', async () => {
    for (const [estimate, rate] of [[null, FALLBACK_STEP_RATE], [0.2, FALLBACK_STEP_RATE], [2.4, 3], [9_999, MAX_STEP_RATE]] as const) {
      const w = world()
      w.feeRate = estimate
      await createLaterStep(stepDeps(w))(due({ payTo: FRESH }), PAYER, none)
      expect(w.calls.next[0]?.feeRate).toBe(rate)
    }
  })

  it('pays the address the wallet pays from after the wallet was silent for the whole wait, and takes no address later', async () => {
    const w = world()
    w.fresh = async () => await new Promise<never>(() => {})
    await createLaterStep(stepDeps(w, { freshAddressMs: 5 }))(due(), PAYER, none)
    expect(w.calls.next[0]?.address).toBe(PAYING)
    expect(w.calls.signed[0]?.path).toBeUndefined()
  })

  it('stops, signing nothing, when the leg is stopped while the wallet is silent', async () => {
    const w = world()
    w.fresh = async () => await new Promise<never>(() => {})
    const stop = new AbortController()
    w.during.fresh = () => { queueMicrotask(() => { stop.abort() }) }
    await expect(createLaterStep(stepDeps(w))(due(), PAYER, stop.signal)).rejects.toMatchObject({ kind: 'unavailable' })
    expect(w.calls.signed).toEqual([])
  })

  it('says which Account to make main, and signs nothing, when the key is not the one the leg holds', async () => {
    const w = world()
    w.key = OTHER_KEY
    const failure = createLaterStep(stepDeps(w))(due(), PAYER, none)
    await expect(failure).rejects.toBeInstanceOf(RefundAccountError)
    await expect(createLaterStep(stepDeps(w))(due(), PAYER, none)).rejects.toMatchObject({ account: 'Savings' })
  })

  it('hands a signed step back, never asking for another, until the state it is given holds it', async () => {
    const w = world()
    const step = createLaterStep(stepDeps(w))
    const first = await step(due({ payTo: FRESH }), PAYER, none)
    const second = await step(due({ payTo: FRESH }), PAYER, none)
    expect(second.step).toEqual(first.step)
    expect(w.calls.signed).toHaveLength(1)
    expect(w.calls.sent).toEqual([])
  })
})

describe('the key of a leg', () => {
  it('is asked for at a random index under 2^31 and kept with the Account\'s name', async () => {
    const take = createTakeLegKey({ portsFor: portsOf(world()), accountName: async () => 'Savings' })
    const first = await take('https://shop.eth', none)
    const second = await take('https://shop.eth', none)
    expect(first).toEqual({ index: expect.any(Number) as number, publicKey: '02'.repeat(33), account: 'Savings' })
    for (const key of [first, second]) expect(key.index).toBeLessThan(2 ** 31)
    expect(first.index).not.toBe(second.index)
  })

  it('is unavailable when the wallet cannot give it or gives no compressed key', async () => {
    const w = world()
    w.key = new Uint8Array(32)
    await expect(createTakeLegKey({ portsFor: portsOf(w) })('https://shop.eth', none)).rejects.toBeInstanceOf(LegError)
  })

  it('is held only by the Account that gives the same bytes', async () => {
    const w = world()
    const key = { index: 1, publicKey: '02'.repeat(33) }
    w.key = KEY
    expect(await holdsLegKey(portsOf(w), key, PAYER, none)).toBe(true)
    w.key = OTHER_KEY
    expect(await holdsLegKey(portsOf(w), key, PAYER, none)).toBe(false)
  })
})
