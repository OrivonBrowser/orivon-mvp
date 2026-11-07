// A Bitcoin send that was tried and that no node shows yet can be let go by the person while its payment goes on: Dismiss is offered from the first send, the site is told the payment
// failed, and the refusal of a later payment that names Dismiss is true. A refusal of a check keeps a record and says why in the log, and the lines of the log name the payment.
import { chmodSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LegError, UnresolvedSendError } from '../executors/executor.js'
import type { LegState } from '../executors/executor.js'
import { UNRESOLVED_REFUSAL } from '../executors/unresolved-sends.js'
import { LOCKUP_DISMISS_RISK, SEND_DISMISS_RISK, SWAP_LOST_WORDS } from '../payments-view.js'
import { heldOf, legOf, NOW, PAYEE, paymentOf, planOf, storedLeg } from './payments-fixture.js'
import { bitcoinHeld, ID, launch, TXID } from './runner-launch.js'

/** A delay that reports it was reached and then waits for the runner to stop, so that a payment that goes on stays as it is for the test to look at. */
function standing (): { readonly delay: (ms: number, signal: AbortSignal) => Promise<void>, readonly reached: Promise<void> } {
  let reach: () => void = () => {}
  const reached = new Promise<void>((resolve) => { reach = resolve })
  return {
    reached,
    delay: async (_ms, signal) => {
      reach()
      await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    }
  }
}

const tried = (over: Partial<LegState> = {}): LegState => bitcoinHeld({ phase: 'signed', broadcastAt: NOW, intentAt: NOW - 5, ...over })
const live = (held: LegState = tried()) => paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'broadcast', held })] })

describe('a payment whose Bitcoin send was tried and that no node shows', () => {
  it('is offered Dismiss with the risk to be told between two presses, and dismissing it lets the send go and takes the payment off the list', async () => {
    const wait = standing()
    const run = launch([live()], { advance: (state) => state }, { delay: wait.delay })
    run.runner.resume()
    await wait.reached
    expect(run.runner.view().items[0]).toMatchObject({ status: 'active', actions: ['dismiss'], dismissRisk: SEND_DISMISS_RISK })
    expect(run.runner.dismiss(ID)).toBe(true)
    expect(run.executor.released.map((state) => state.txid)).toEqual([TXID])
    expect(run.executor.dismissed).toEqual(run.executor.released)
    expect(run.file().payments).toEqual([])
    expect(run.runner.view().items).toEqual([])
    run.runner.stop()
  })

  describe('whose swap is not in the file of swaps', () => {
    const lockup = (n: number) => paymentOf({ id: `a1b2c3d4e5f6071${String(n)}`, legs: [storedLeg({ leg: legOf(true, 'fake', { mechanism: 'lightning' }), destination: PAYEE, state: 'broadcast', held: tried() })] })
    const gone = (): never => { throw new LegError('unavailable', 'the swap for this payment is not in the file of swaps', 'swap-not-found') }

    it('is parked as lost and offered Dismiss with the risk of a lockup, which ends the watch and lets the lockup go', async () => {
      const run = launch([lockup(0)], { advance: gone })
      run.runner.resume()
      await run.runner.settled()
      expect(run.runner.problems()).toMatchObject([{ reason: 'swap-not-found' }])
      expect(run.runner.view().items[0]).toMatchObject({ status: 'waiting', now: SWAP_LOST_WORDS, actions: ['dismiss'], dismissRisk: LOCKUP_DISMISS_RISK })
      expect(run.runner.dismiss(`a1b2c3d4e5f60710`)).toBe(true)
      expect(run.executor.released.map((state) => state.txid)).toEqual([TXID])
      expect(run.file().payments).toEqual([])
      expect(run.runner.view().items).toEqual([])
    })

    it('gives its place among the active payments back when it is dismissed', async () => {
      const run = launch([0, 1, 2, 3].map(lockup), { advance: gone })
      run.runner.resume()
      await run.runner.settled()
      expect(run.runner.begin(planOf([legOf(true)]))).toEqual({ ok: false, reason: 'busy' })
      expect(run.runner.dismiss('a1b2c3d4e5f60712')).toBe(true)
      expect(run.runner.begin(planOf([legOf(true)]))).toMatchObject({ ok: true })
      run.runner.stop()
    })
  })

  it('stops the step that waits on a node when it is dismissed: the step is let go again when it answers, and nothing of it is kept', async () => {
    let open: () => void = () => {}
    const answer = new Promise<void>((resolve) => { open = resolve })
    let reach: () => void = () => {}
    const reached = new Promise<void>((resolve) => { reach = resolve })
    const run = launch([live()], {})
    let given: AbortSignal | undefined
    run.executor.advance = async (state, signal) => {
      run.executor.advanced.push(state)
      given = signal
      reach()
      await answer
      return { ...state, phase: 'broadcast', broadcastAt: NOW + 1 }
    }
    run.runner.resume()
    await reached
    expect(given?.aborted).toBe(false)
    expect(run.runner.dismiss(ID)).toBe(true)
    expect(given?.aborted).toBe(true)
    open()
    await run.runner.settled()
    expect(run.executor.advanced).toHaveLength(1)
    expect(run.executor.released.map((state) => state.broadcastAt)).toEqual([NOW, NOW + 1])
    expect(run.file().payments).toEqual([])
    expect(run.runner.view().items).toEqual([])
  })

  it('logs the reason when a step is refused, without anything that could trace the payment, and ends the payment with a record', async () => {
    const run = launch([live()], { advance: () => { throw new LegError('refused', `the signed transaction is not the one that was sent (${TXID})`) } })
    run.runner.resume()
    await run.runner.settled()
    expect(run.logs).toContain(`[payments] payment ${ID}: a check refused it: the signed transaction is not the one that was sent ((left out))`)
    expect(run.logs.join('\n')).not.toContain(TXID)
    expect(run.executor.released.map((state) => state.txid)).toEqual([TXID])
    expect(run.executor.dismissed).toEqual([])
    expect(run.runner.problems()).toMatchObject([{ reason: 'check-failed' }])
  })

  it('tells the site the payment failed when it is dismissed', async () => {
    const wait = standing()
    const run = launch([], { held: () => tried({ executor: 'fake' }), advance: (state) => state }, { delay: wait.delay })
    const begun = run.runner.begin(planOf([legOf(true)]))
    if (!begun.ok) throw new Error('the payment was not begun')
    await wait.reached
    expect(run.runner.view().items[0]).toMatchObject({ actions: ['dismiss'] })
    expect(run.runner.dismiss(begun.id)).toBe(true)
    expect(await begun.outcome).toBe('failed')
    expect(await begun.txid).toBeUndefined()
    run.runner.stop()
  })

  it('does nothing when the disk refuses the file without the payment: the payment, its hold and its site stay as they were, and the file still holds it', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const wait = standing()
    const run = launch([], { held: () => tried({ executor: 'fake' }), advance: (state) => state }, { delay: wait.delay })
    const begun = run.runner.begin(planOf([legOf(true)]))
    if (!begun.ok) throw new Error('the payment was not begun')
    let told: string | undefined
    void begun.outcome.then((outcome) => { told = outcome })
    await wait.reached
    const before = run.file()
    chmodSync(run.dir, 0o500)
    try {
      expect(run.runner.dismiss(begun.id)).toBe(false)
    } finally {
      chmodSync(run.dir, 0o700)
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(told).toBeUndefined()
    expect(run.executor.released).toEqual([])
    expect(run.runner.view().items).toHaveLength(1)
    expect(run.runner.view().items[0]).toMatchObject({ status: 'active', actions: ['dismiss'] })
    expect(run.file()).toEqual(before)
    expect(run.logs.join('\n')).toContain(`[payments] payment ${begun.id}: Dismiss did nothing, because the file could not be saved`)
    // The disk takes the write again: the same Dismiss goes through, and the site is told then.
    expect(run.runner.dismiss(begun.id)).toBe(true)
    expect(await begun.outcome).toBe('failed')
    expect(run.executor.released).toHaveLength(1)
    expect(run.executor.dismissed).toHaveLength(1)
    expect(run.file().payments).toEqual([])
    run.runner.stop()
  })

  it.each([
    ['a send a node now shows', 'confirming', 'dismissed while a step found its send shown'],
    ['a payment that is done', 'done', 'dismissed while a step found its send shown'],
    ['a lockup that is mined and whose refund is due', 'refund-pending', 'dismissed while a step found its refund due']
  ] as const)('says in the log that a step which outlasted the Dismiss found %s, and lets the step go', async (_name, phase, words) => {
    const run = launch([live()], {})
    let open: () => void = () => {}
    const answer = new Promise<void>((resolve) => { open = resolve })
    let reach: () => void = () => {}
    const reached = new Promise<void>((resolve) => { reach = resolve })
    run.executor.advance = async (state) => {
      reach()
      await answer
      return { ...state, phase }
    }
    run.runner.resume()
    await reached
    expect(run.runner.dismiss(ID)).toBe(true)
    open()
    await run.runner.settled()
    expect(run.logs).toContain(`[payments] payment ${ID}: ${words}`)
    expect(run.executor.released.map((state) => state.phase)).toEqual(['signed', phase])
    expect(run.executor.dismissed).toEqual(run.executor.released)
    expect(run.file().payments).toEqual([])
  })

  it('logs nothing of the kind when the step that outlasted the Dismiss found nothing new', async () => {
    const run = launch([live()], {})
    let open: () => void = () => {}
    const answer = new Promise<void>((resolve) => { open = resolve })
    let reach: () => void = () => {}
    const reached = new Promise<void>((resolve) => { reach = resolve })
    run.executor.advance = async (state) => {
      reach()
      await answer
      return { ...state, phase: 'broadcast' }
    }
    run.runner.resume()
    await reached
    expect(run.runner.dismiss(ID)).toBe(true)
    open()
    await run.runner.settled()
    expect(run.logs.filter((line) => /dismissed while a step/.test(line))).toEqual([])
  })

  it.each([
    ['a transaction a node shows', () => tried({ phase: 'confirming' })],
    ['an Ethereum transaction', () => heldOf({ phase: 'signed', broadcastAt: NOW })]
  ])('cannot be dismissed while it goes on when it holds %s', async (_name, held) => {
    const wait = standing()
    const run = launch([live(held())], { advance: (state) => state }, { delay: wait.delay })
    run.runner.resume()
    await wait.reached
    expect(run.runner.view().items[0]?.actions).toEqual([])
    expect(run.runner.dismiss(ID)).toBe(false)
    expect(run.executor.released).toEqual([])
    run.runner.stop()
  })

  it('makes the refusal of a later payment true: it names Dismiss, and the earlier payment offers it', async () => {
    const wait = standing()
    const run = launch([live()], { advance: (state) => state, start: () => { throw new UnresolvedSendError(false, UNRESOLVED_REFUSAL) } }, { delay: wait.delay })
    run.runner.resume()
    await wait.reached
    const begun = run.runner.begin(planOf([legOf(true)]))
    if (!begun.ok) throw new Error('the payment was not begun')
    expect(await begun.outcome).toBe('failed')
    const items = run.runner.view().items
    const refused = items.find((item) => item.id !== ID)
    expect(refused?.now).toMatch(/Dismiss the earlier payment to pay again/)
    expect(items.find((item) => item.id === ID)?.actions).toEqual(['dismiss'])
    expect(run.runner.dismiss(ID)).toBe(true)
    run.runner.stop()
  })
})

describe('a payment a check refused', () => {
  it('keeps a record the person can dismiss, and logs the reason without anything that could trace the payment', async () => {
    const id = 'ab'.repeat(32)
    const run = launch([], { start: () => { throw new LegError('refused', `the signed transaction is not the payment that was confirmed (${id}, bc1qxyzxyzxyzxyzxyzxyzxyz)`) } })
    const begun = run.runner.begin(planOf([legOf(true)]))
    if (!begun.ok) throw new Error('the payment was not begun')
    expect(await begun.outcome).toBe('failed')
    await run.runner.settled()
    const lines = run.logs.filter((line) => /a check refused it/.test(line))
    expect(lines).toEqual([`[payments] payment ${begun.id}: a check refused it: the signed transaction is not the payment that was confirmed ((left out), (left out))`])
    expect(run.logs.join('\n')).not.toContain(id)
    expect(run.file().payments).toHaveLength(1)
    expect(run.runner.view().items[0]).toMatchObject({ status: 'stopped', actions: ['dismiss'] })
    expect(run.runner.problems()).toMatchObject([{ reason: 'check-failed' }])
    expect(run.runner.dismiss(begun.id)).toBe(true)
    expect(run.file().payments).toEqual([])
  })
})

describe('the log of the runner', () => {
  it('says why a step failed, naming the payment', async () => {
    const run = launch([live()], { advance: (state) => ({ ...state, phase: 'failed', failure: 'the network did not accept the payment' }) })
    run.runner.resume()
    await run.runner.settled()
    expect(run.logs).toContain(`[payments] payment ${ID}: a step failed: the network did not accept the payment`)
  })
})
