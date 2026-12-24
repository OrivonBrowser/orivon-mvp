// A later step that ends the leg as failed: the runner ends the payment and keeps the record that says money moved.
import { describe, expect, it } from 'vitest'
import { lockExecutor, runLock, world } from './step-rig.js'

describe('a later step after which the payment is failed', () => {
  it('ends the payment, which is listed with why it stopped', async () => {
    const w = world()
    const executor = lockExecutor(w, {
      next: async () => ({ kind: 'spend', standard: 'BTC_0_1', psbt: new Uint8Array([1]), ends: 'sent' }),
      recheck: async (state) => state.step === undefined ? undefined : { ...state, phase: 'failed' }
    })
    const lock = await runLock(w, { executor })
    await lock.run.runner.settled()
    const stored = JSON.parse(lock.run.file()) as { payments: Array<{ legs: Array<{ state: string, stop?: string }> }> }
    expect(stored.payments.map((payment) => payment.legs.map(({ state, stop }) => [state, stop]))).toEqual([[['failed', 'network-failed']]])
    expect(w.calls.sent).toHaveLength(1)
    expect(lock.run.runner.problems()).toHaveLength(1)
  })
})
