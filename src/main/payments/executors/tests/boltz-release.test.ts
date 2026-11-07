// A Boltz lockup the runner lets go has its swap settled when the person dismissed its payment or nothing of it was sent; one that was sent and is let go for another reason keeps it.
import { describe, expect, it } from 'vitest'
import { createBoltzExecutor } from '../boltz.js'
import { PortError } from '../ports.js'
import { createUnresolvedSends } from '../unresolved-sends.js'
import { rig } from './boltz-rig.js'
import { sent } from './boltz-steps.js'

describe('the release of a Boltz lockup', () => {
  it('leaves the swap of a lockup that was sent unsettled when the leg is let go for a reason other than a dismissal', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    executor.release?.(state)
    expect(r.w.settled).toEqual([])
  })

  it('settles the swap of a lockup that was sent when the person dismissed the payment', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    executor.release?.(state, true)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('settles the swap of a lockup that was signed and never sent, whoever lets it go', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(), r.signal)
    executor.release?.(signed)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('keeps the coins of a lockup that was sent held when the leg is let go for a reason other than a dismissal, and frees them when the person dismissed it', async () => {
    const r = rig()
    const unresolved = createUnresolvedSends()
    const executor = createBoltzExecutor({ ...r.deps, unresolved })
    const signed = await executor.start(await r.confirm(), r.signal)
    // The first send timed out: the lockup may have reached the network, and its coins are held back from a new payment.
    r.w.sendError = new PortError('unknown')
    const state = await executor.advance(signed, r.signal)
    expect(state).toMatchObject({ phase: 'signed', broadcastAt: expect.any(Number) })
    expect(unresolved.sends()).toHaveLength(1)
    executor.release?.(state)
    expect(unresolved.sends()).toHaveLength(1)
    executor.release?.(state, true)
    expect(unresolved.sends()).toHaveLength(0)
  })
})
