import { describe, expect, it, vi } from 'vitest'
import { LegError } from '../executors/executor.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { disk, FRESH, lockExecutor, OTHER_KEY, KEY, PAYING, RAW, runLock, STEP_TXID, world } from './step-rig.js'
import { rig } from './runner-rig.js'

const stateOf = (file: string): string => (JSON.parse(file) as { payments: Array<{ legs: Array<{ state: string }> }> }).payments[0]?.legs[0]?.state ?? 'gone'
const heldIn = (file: string): Record<string, unknown> => (JSON.parse(file) as { payments: Array<{ legs: Array<{ held: Record<string, unknown> }> }> }).payments[0]?.legs[0]?.held ?? {}
const idle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 20)) }

describe('a later step, carried by the runner', () => {
  it('takes a fresh address, asks the step for it, signs once with the leg\'s key and ends when a block has it', async () => {
    const w = world()
    const lock = await runLock(w)
    await lock.run.runner.settled()
    expect(w.calls.next).toEqual([{ address: FRESH.address, feeRate: 3 }])
    expect(w.calls.signed.map((call) => [call.index, call.path])).toEqual([[1234, FRESH.path]])
    expect(w.calls.sent).toEqual([bytesToHex(RAW)])
    expect(w.calls.fresh).toBe(1)
    expect(stateOf(lock.run.file())).toBe('refunded')
  })

  it('has the address on disk before the step is asked for, and the signed bytes on disk before the send', async () => {
    const w = world()
    let file = (): string => ''
    const atNext: unknown[] = []
    const atSend: unknown[] = []
    w.during.next = () => { atNext.push(heldIn(file())['payTo']) }
    w.during.send = () => { atSend.push(heldIn(file())['step']) }
    const lock = await runLock(w)
    file = lock.run.file
    await lock.run.runner.settled()
    expect(atNext).toEqual([FRESH])
    expect(atSend).toEqual([{ hex: bytesToHex(RAW), txid: STEP_TXID, ends: 'returned' }])
  })

  describe('when the disk refuses a write', () => {
    it('asks nothing while the step being due is not on disk', async () => {
      const w = world()
      let dir = ''
      const early: number[] = []
      let refused = false
      const lock = await runLock(w, {
        onDue: (at) => { if (!refused) { refused = true; dir = at(); disk.refuse(dir) } },
        afterPolls: (polls) => { if (polls === 3) { early.push(w.calls.keys + w.calls.signed.length); disk.allow(dir) } }
      })
      await lock.run.runner.settled()
      expect(early).toEqual([0])
      expect(w.calls.signed).toHaveLength(1)
      expect(stateOf(lock.run.file())).toBe('refunded')
    })

    it('signs nothing while the address is not on disk, and takes one address only', async () => {
      const w = world()
      let dir = ''
      const early: number[] = []
      w.during.fresh = () => { disk.refuse(dir) }
      const lock = await runLock(w, { afterPolls: (polls) => { if (polls === 3) { early.push(w.calls.signed.length + w.calls.next.length + w.calls.sent.length); disk.allow(dir) } } })
      dir = lock.run.dir
      await lock.run.runner.settled()
      expect(early).toEqual([0])
      expect(w.calls.fresh).toBe(1)
      expect(w.calls.signed).toHaveLength(1)
    })

    it('sends nothing while the signed bytes are not on disk, and never asks for them again', async () => {
      const w = world()
      let dir = ''
      const early: number[] = []
      w.during.sign = () => { disk.refuse(dir) }
      const lock = await runLock(w, { afterPolls: (polls) => { if (polls === 3) { early.push(w.calls.sent.length); disk.allow(dir) } } })
      dir = lock.run.dir
      await lock.run.runner.settled()
      expect(early).toEqual([0])
      expect(w.calls.signed).toHaveLength(1)
      expect(w.calls.next).toHaveLength(1)
      expect(stateOf(lock.run.file())).toBe('refunded')
    })

    it('signs nothing again when the record of the end is refused: a restart finds the signed bytes and sends those', async () => {
      const w = world()
      let dir = ''
      w.during.send = () => { disk.refuse(dir) }
      const lock = await runLock(w)
      dir = lock.run.dir
      await lock.run.runner.settled()
      lock.run.runner.stop()
      disk.allow(dir)
      expect(heldIn(lock.run.file())['step']).toBeDefined()
      expect(stateOf(lock.run.file())).toBe('refund-pending')

      const later = world()
      const again = rig({ dir, executors: [lockExecutor(later)] })
      again.runner.resume()
      await again.runner.settled()
      expect(later.calls.signed).toEqual([])
      expect(later.calls.next).toEqual([])
      expect(later.calls.sent).toEqual([bytesToHex(RAW)])
      expect(stateOf(again.file())).toBe('refunded')
    })
  })

  it('sends the same bytes again, and asks no second signature, until a block has them', async () => {
    const w = world()
    w.seen = null
    const lock = await runLock(w, { afterPolls: (polls) => { if (polls === 4) w.seen = 1 } })
    await lock.run.runner.settled()
    expect(w.calls.signed).toHaveLength(1)
    expect(w.calls.sent.length).toBeGreaterThan(1)
    expect(new Set(w.calls.sent).size).toBe(1)
    expect(stateOf(lock.run.file())).toBe('refunded')
  })

  it('stays due when the person says no, is asked again on a request, and builds it with the address already kept', async () => {
    const w = world()
    let refuse = true
    w.sign = () => { if (refuse) throw new LegError('declined', 'no') }
    const lock = await runLock(w)
    await lock.run.runner.settled()
    expect(stateOf(lock.run.file())).toBe('refund-pending')
    expect(lock.run.runner.view().items[0]?.actions).toContain('ask-again')
    expect(lock.run.runner.view().items[0]?.now).toContain('a step of this payment is waiting for your signature')
    expect(lock.run.runner.view().items[0]?.now).toContain('fixture says: the service did not pay')
    refuse = false
    expect(lock.run.runner.askAgain(lock.id)).toBe(true)
    await lock.run.runner.settled()
    expect(w.calls.fresh).toBe(1)
    expect(stateOf(lock.run.file())).toBe('refunded')
  })

  it('is asked at the next launch over the wallet\'s page, in the paying site\'s name', async () => {
    const w = world()
    w.sign = () => { throw new LegError('cancelled', 'closed') }
    const lock = await runLock(w)
    await lock.run.runner.settled()
    lock.run.runner.stop()
    const later = world()
    const again = rig({ dir: lock.run.dir, executors: [lockExecutor(later)] })
    again.runner.resume()
    await again.runner.settled()
    expect(later.calls.signed.map((call) => call.payer)).toEqual([{ origin: 'https://shop.eth', background: true }])
    expect(later.calls.fresh).toBe(0)
  })

  it('signs nothing while another Account is main, names that Account, and signs once it is main again', async () => {
    const w = world()
    w.key = OTHER_KEY
    const lock = await runLock(w)
    await lock.run.runner.settled()
    expect(w.calls.signed).toEqual([])
    expect(w.calls.fresh).toBe(0)
    expect(w.calls.next).toEqual([])
    expect(lock.run.runner.view().items[0]?.now).toContain('Savings, the Account this payment\'s key was made with')
    w.key = KEY
    lock.run.runner.askAgain(lock.id)
    await lock.run.runner.settled()
    expect(w.calls.signed).toHaveLength(1)
  })

  describe('when the integration is away', () => {
    it('waits, names the site to add back, signs nothing, and goes on by itself once it is back', async () => {
      const w = world()
      let away: { site: string, off: boolean } | undefined = { site: 'boltz.orivon.eth', off: false }
      let words = ''
      let actions: readonly string[] = []
      let early = -1
      let run: Awaited<ReturnType<typeof runLock>> | undefined
      run = await runLock(w, {
        away: () => away,
        afterPolls: (polls) => {
          if (polls !== 5) return
          words = run?.run.runner.view().items[0]?.now ?? ''
          actions = run?.run.runner.view().items[0]?.actions ?? []
          early = w.calls.keys + w.calls.signed.length + w.calls.next.length
          away = undefined
        }
      })
      await run.run.runner.settled()
      expect(words).toContain('This payment needs the integration from boltz.orivon.eth. Add it back in Integrations and the payment goes on by itself.')
      expect(actions).toEqual([])
      expect(early).toBe(0)
      expect(w.calls.signed).toHaveLength(1)
      expect(stateOf(run.run.file())).toBe('refunded')
    })

    it('says to turn it on when it is only off', async () => {
      const w = world()
      const lock = await runLock(w, { away: () => ({ site: 'boltz.orivon.eth', off: true }) })
      await vi.waitFor(() => { expect(lock.run.runner.view().items[0]?.now).toContain('Turn it on in Integrations') })
      lock.run.runner.stop()
    })

    it('goes on sending a step already signed, which needs no page', async () => {
      const w = world()
      w.seen = null
      let away: { site: string, off: boolean } | undefined
      const lock = await runLock(w, {
        away: () => away,
        afterPolls: (polls) => {
          if (w.calls.signed.length > 0) away = { site: 'boltz.orivon.eth', off: false }
          if (polls === 8) w.seen = 1
        }
      })
      await lock.run.runner.settled()
      expect(w.calls.sent.length).toBeGreaterThan(1)
      expect(w.calls.signed).toHaveLength(1)
      expect(stateOf(lock.run.file())).toBe('refunded')
    })
  })

  it('pays the address the wallet pays from when it gives no fresh one, and keeps no address', async () => {
    const w = world()
    w.fresh = async () => ({ ok: false, reason: 'no addresses left' })
    const lock = await runLock(w)
    await lock.run.runner.settled()
    expect(w.calls.next.map((call) => call.address)).toEqual([PAYING])
    expect(w.calls.signed[0]?.path).toBeUndefined()
    expect(heldIn(lock.run.file())['payTo']).toBeUndefined()
    await idle()
  })
})
