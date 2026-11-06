import { describe, expect, it } from 'vitest'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import type { LegState } from '../executor.js'
import { FRESH_ADDRESS, FRESH_OK, FRESH_PATH, OWN_ADDRESS, PAYER, rig, STRANGER_ADDRESS } from './boltz-rig.js'
import type { Rig } from './boltz-rig.js'
import { claim, due, mine, refusal, sent } from './boltz-steps.js'

describe('the address of the person\'s own that a refund pays', () => {
  const paidTo = (r: Rig): Uint8Array | undefined => readSpendingTransaction(r.w.sent[r.w.sent.length - 1] ?? new Uint8Array())?.outputs[0]?.script

  it('is taken when the refund falls due, kept with the swap before the signature is asked, paid, and named to the wallet by its path', async () => {
    const r = rig({ fresh: FRESH_OK })
    const { state, executor } = await due(r)
    expect(r.w.freshAsks).toBe(0)
    r.w.address = STRANGER_ADDRESS
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.freshAsks).toBe(1)
    expect(r.w.updates).toEqual([{ id: r.w.record.id, refundAddress: FRESH_ADDRESS, refundAddressPath: FRESH_PATH }])
    expect(r.w.events).toEqual(['address kept', 'signature asked'])
    expect(paidTo(r)).toEqual(decodeAddress(FRESH_ADDRESS)?.script)
    expect(r.w.refundPayeePaths).toEqual([FRESH_PATH])
  })

  it('is not taken for a swap that is claimed, nor while the refund is only due', async () => {
    const r = rig({ fresh: FRESH_OK })
    const { state, executor } = await sent(r)
    mine(r, state)
    r.w.word = 'transaction.claimed'
    claim(r, state)
    expect((await executor.advance(state, r.signal)).phase).toBe('done')
    expect(r.w.freshAsks).toBe(0)
    expect(r.w.updates).toEqual([])
    const waiting = rig({ fresh: FRESH_OK })
    await due(waiting)
    expect(waiting.w.freshAsks).toBe(0)
  })

  it('is the same after a restart, however the first signature ended: the wallet is asked once, and the kept address is used', async () => {
    const r = rig({ fresh: FRESH_OK })
    const { state, executor } = await due(r)
    r.w.refundAnswer = 'cancel'
    await refusal(Promise.resolve(executor.refund?.(state, PAYER, r.signal)))
    expect(r.w.updates).toHaveLength(1)
    r.w.refundAnswer = 'sign'
    r.w.fresh = { ok: true, address: STRANGER_ADDRESS, path: "m/84'/0'/0'/0/9" }
    expect((await r.executor().refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.freshAsks).toBe(1)
    expect(r.w.refundPayeePaths).toEqual([FRESH_PATH, FRESH_PATH])
    expect(paidTo(r)).toEqual(decodeAddress(FRESH_ADDRESS)?.script)
  })

  it('is the address already kept with the record, and the wallet is not asked', async () => {
    const r = rig({ fresh: FRESH_OK, recorded: true })
    const { state, executor } = await due(r)
    r.w.address = STRANGER_ADDRESS
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.freshAsks).toBe(0)
    expect(r.w.updates).toEqual([])
    expect(paidTo(r)).toEqual(decodeAddress(FRESH_ADDRESS)?.script)
    expect(r.w.refundPayeePaths).toEqual([FRESH_PATH])
  })

  it.each([
    ['the wallet has handed out as many as the balance reads', { ok: false as const, reason: 'the wallet already keeps 100 addresses of its own' }, 0],
    ['the wallet could not save the address it was giving', { ok: false as const, reason: 'the wallet could not save the address it was giving' }, 0],
    ['the wallet makes an address that is not a Bitcoin address', { ok: true as const, address: 'hello', path: FRESH_PATH }, 0],
    ['the wallet makes a path of another coin', { ok: true as const, address: FRESH_ADDRESS, path: "m/84'/1'/0'/0/7" }, 0]
  ])('falls back to the address that funded the lockup, and says so in the log, when %s: a refund is never lost for want of an address, and no index is kept for an address that cannot be used', async (_name, answer, kept) => {
    const r = rig({ fresh: answer })
    const { state, executor } = await due(r)
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(paidTo(r)).toEqual(decodeAddress(OWN_ADDRESS)?.script)
    expect(r.w.refundPayeePaths).toEqual([undefined])
    expect(r.w.updates).toEqual([])
    expect(r.w.taken).toBe(kept)
    expect(r.w.logs).toHaveLength(1)
    expect(r.w.logs[0]).toContain('the refund of swap #1 goes to the address that funded the lockup')
    expect(r.w.logs[0]).not.toContain(r.w.record.id)
    expect(r.w.logs[0]).not.toContain(OWN_ADDRESS)
  })

  it('judges the address the wallet made before the wallet keeps its index: one that cannot be used is refused to the wallet by name', async () => {
    const r = rig({ fresh: { ok: true, address: 'hello', path: FRESH_PATH } })
    const { state, executor } = await due(r)
    await executor.refund?.(state, PAYER, r.signal)
    expect(r.w.rejected).toEqual(['the wallet gave an address that cannot be used'])
    expect(r.w.taken).toBe(0)
  })

  it('falls back to the address that funded the lockup, and says so in the log, when the store cannot keep the address: nothing is signed to an address that a restart would not know', async () => {
    const r = rig({ fresh: FRESH_OK })
    const { state, executor } = await due(r)
    r.w.updateFails = true
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(paidTo(r)).toEqual(decodeAddress(OWN_ADDRESS)?.script)
    expect(r.w.refundPayeePaths).toEqual([undefined])
    expect(r.w.logs).toHaveLength(1)
    expect(r.w.logs[0]).toContain('could not be kept')
  })

  it('takes one index for a swap whose record cannot be written, however often the refund is tried: the address the wallet kept is kept with the swap when the store can', async () => {
    const r = rig({ fresh: FRESH_OK })
    const { state, executor } = await due(r)
    r.w.updateFails = true
    r.w.refundAnswer = 'cancel'
    await refusal(Promise.resolve(executor.refund?.(state, PAYER, r.signal)))
    await refusal(Promise.resolve(executor.refund?.(state, PAYER, r.signal)))
    expect([r.w.freshAsks, r.w.taken]).toEqual([1, 1])
    r.w.updateFails = false
    r.w.refundAnswer = 'sign'
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect([r.w.freshAsks, r.w.taken]).toEqual([1, 1])
    expect(r.w.updates).toEqual([{ id: r.w.record.id, refundAddress: FRESH_ADDRESS, refundAddressPath: FRESH_PATH }])
    expect(paidTo(r)).toEqual(decodeAddress(FRESH_ADDRESS)?.script)
    expect(r.w.refundPayeePaths.slice(-1)).toEqual([FRESH_PATH])
  })

  it('names the address the wallet pays from, and not the one that funded the lockup, when the two differ and no address is given', async () => {
    const r = rig({ fresh: { ok: false, reason: 'the wallet already keeps 100 addresses of its own' } })
    const { state, executor } = await due(r)
    r.w.address = STRANGER_ADDRESS
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(paidTo(r)).toEqual(decodeAddress(STRANGER_ADDRESS)?.script)
    expect(r.w.logs).toHaveLength(1)
    expect(r.w.logs[0]).toContain('the refund of swap #1 goes to the address the wallet pays from now, which is not the one that funded the lockup')
    expect(r.w.logs[0]).not.toContain('goes to the address that funded')
    expect(r.w.logs[0]).not.toContain(STRANGER_ADDRESS)
    expect(r.w.logs[0]).not.toContain(OWN_ADDRESS)
  })

  it('says nothing was signed, and does not say where the refund goes, when no address is given and the one to pay instead cannot be read', async () => {
    const r = rig({ fresh: { ok: false, reason: 'the wallet already keeps 100 addresses of its own' } })
    const { state, executor } = await due(r)
    r.w.addressDown = true
    expect((await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())).kind).toBe('unavailable')
    expect(r.w.refundSigns).toBe(0)
    expect(r.w.logs).toHaveLength(1)
    expect(r.w.logs[0]).toContain('nothing was signed')
    expect(r.w.logs[0]).toContain('already keeps 100')
    expect(r.w.logs[0]).not.toContain('goes to')
  })

  describe('when the wallet does not answer', () => {
    const tick = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 5)) }

    it('pays the address the wallet pays from after the deadline, says so in the log, and takes no index', async () => {
      const r = rig({ fresh: FRESH_OK, freshMode: 'hang', freshMs: 20 })
      const { state, executor } = await due(r)
      expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
      expect(paidTo(r)).toEqual(decodeAddress(OWN_ADDRESS)?.script)
      expect(r.w.refundPayeePaths).toEqual([undefined])
      expect(r.w.logs).toHaveLength(1)
      expect(r.w.logs[0]).toContain('did not answer in time')
      expect(r.w.logs[0]).toContain('goes to the address that funded the lockup')
      expect(r.w.logs[0]).not.toContain(OWN_ADDRESS)
      expect([r.w.taken, r.w.updates]).toEqual([0, []])
    })

    it('takes no index from an answer that comes after the deadline: the signal it was given has fired', async () => {
      const r = rig({ fresh: FRESH_OK, freshMode: 'late', freshMs: 20 })
      const { state, executor } = await due(r)
      expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
      r.w.release?.()
      await tick()
      expect([r.w.freshAsks, r.w.taken]).toEqual([1, 0])
    })

    it('stops the refund, signs nothing and takes no index when the leg is stopped while it waits, as at a quit', async () => {
      const r = rig({ fresh: FRESH_OK, freshMode: 'late' })
      const { state, executor } = await due(r)
      const controller = new AbortController()
      const running = refusal(Promise.resolve(executor.refund?.(state, PAYER, controller.signal)))
      await tick()
      controller.abort()
      expect((await running).kind).toBe('unavailable')
      r.w.release?.()
      await tick()
      expect([r.w.refundSigns, r.w.taken, r.w.logs]).toEqual([0, 0, []])
    })
  })

  it('is not asked for again when signed bytes are held for the address that funded the lockup: they are sent again to it', async () => {
    const r = rig({ fresh: { ok: false, reason: 'the wallet already keeps 100 addresses of its own' } })
    r.w.refundConfirmations = 0
    const { state, executor } = await due(r)
    const held = await executor.refund?.(state, PAYER, r.signal)
    expect(held?.refundHex).toBeDefined()
    r.w.fresh = FRESH_OK
    expect((await r.executor().refund?.(held as LegState, PAYER, r.signal))?.phase).toBe('refund-pending')
    expect(r.w.freshAsks).toBe(1)
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.updates).toEqual([])
  })
})
