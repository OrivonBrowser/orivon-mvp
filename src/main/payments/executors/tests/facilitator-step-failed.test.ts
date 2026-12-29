// A service that says a payment failed, once a later step is due: the leg ends as failed only when the person's step is in a block, so nothing of theirs is still owed;
// a step that is unsigned, or that no block has, is still offered. Over the real step, the real executor and its reader of answers.
import { describe, expect, it } from 'vitest'
import { FRESH, KEY, lockHeld, STEP_TXID } from '../../tests/step-rig.js'
import type { LegState } from '../executor.js'
import { createLaterStep, judgedSince } from '../facilitator-step.js'
import { channelRig } from './channel-rig.js'
import { sendOver } from './send-over.js'

const PAYER = { origin: 'https://shop.eth', sender: 7 }

function later (said: string) {
  const r = channelRig()
  r.ports.btc.legKey = async () => KEY
  r.ports.btc.freshAddress = async () => ({ ok: true, ...FRESH })
  r.ports.sign.leafSpend = async () => ({ raw: new Uint8Array([2, 0, 0, 0, 9]), txid: STEP_TXID })
  r.world.status = () => ({ state: said })
  const step = createLaterStep({
    portsFor: () => r.ports,
    send: sendOver(() => r.ports),
    next: async () => ({ kind: 'spend', standard: 'BTC_0_1', psbt: new Uint8Array([1]), ends: 'sent' }),
    recheck: judgedSince(r.executor()),
    log: () => {}
  })
  const due = (over: Partial<LegState> = {}): LegState => lockHeld({ executor: 'facilitator-channel', phase: 'refund-pending', payTo: FRESH, ...over })
  return { r, step, due, signed: due({ step: { hex: '02', txid: STEP_TXID, ends: 'sent' } }), take: async (state: LegState) => await step(state, PAYER, r.signal) }
}

describe('a service that says a payment failed while a later step is the person\'s to take', () => {
  it('ends the leg once the step is in a block', async () => {
    const w = later('failed')
    w.r.btc.world.confirmations.set(STEP_TXID, 6)
    expect(await w.take(w.signed)).toMatchObject({ phase: 'failed' })
  })

  it('takes no step away that is not signed yet', async () => {
    const w = later('failed')
    const signed = await w.take(w.due())
    expect(signed).toMatchObject({ phase: 'refund-pending', step: { txid: STEP_TXID } })
  })

  it('goes on sending a signed step that no block has', async () => {
    for (const confirmations of [undefined, 0]) {
      const w = later('failed')
      if (confirmations !== undefined) w.r.btc.world.confirmations.set(STEP_TXID, confirmations)
      expect(await w.take(w.signed)).toBe(w.signed)
    }
  })

  it('still takes a payment or a return the service shows', async () => {
    const w = later('returned')
    w.r.btc.world.confirmations.set(STEP_TXID, 6)
    expect(await w.take(w.signed)).toMatchObject({ phase: 'refunded' })
  })
})
