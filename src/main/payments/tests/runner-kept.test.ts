// The runner keeps the legs it reads again: a Bitcoin leg's intent to send is on disk before the first send, a payment that keeps a send or a swap is never dropped to make
// room, and a payment refused for a send that may still be mined reads that send at once, so that one the network now shows goes on.
import { describe, expect, it } from 'vitest'
import { KEPT_FULL_WORDS } from '../ask-payment.js'
import { endedAs, UnresolvedSendError } from '../executors/executor.js'
import type { LegState } from '../executors/executor.js'
import { MAX_PAYMENTS } from '../in-progress-model.js'
import { heldOf, legOf, NOW, PAYEE, paymentOf, planOf, storedLeg } from './payments-fixture.js'
import { bitcoinHeld, ID, launch, paymentWith, unresolvedHeld, watchedHeld } from './runner-launch.js'

/** What an executor answers when the network refused the send: the leg is over. */
const failedWith = (state: LegState): LegState => ({ ...state, phase: 'failed', failure: 'the network did not accept the payment' })

const idAt = (at: number): string => `00000000000000${at.toString(16).padStart(2, '0')}`

/** A payment that failed and is kept: a send that may still arrive, or a watched swap. */
const keptAt = (at: number, held: LegState): ReturnType<typeof paymentOf> => ({ ...paymentWith(held), id: idAt(at) })

describe('the intent to send, kept before the first send of a Bitcoin leg', () => {
  const signedOn = (network: 'bitcoin' | 'ethereum') => paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'broadcast', held: network === 'bitcoin' ? bitcoinHeld({ phase: 'signed' }) : heldOf({ phase: 'signed' }) })] })

  it('is on disk when the executor is asked to send, and the leg that was sent keeps it', async () => {
    const probe: { file?: () => ReturnType<ReturnType<typeof launch>['file']> } = {}
    const seen: Array<number | undefined> = []
    const run = launch([signedOn('bitcoin')], { advance: (state, call) => {
      if (call > 1) return failedWith(state)
      seen.push(probe.file?.().payments[0]?.legs[0]?.held?.intentAt)
      return { ...state, phase: 'broadcast' }
    } })
    probe.file = run.file
    run.runner.resume()
    await run.runner.settled()
    expect(seen).toEqual([NOW])
    expect(run.executor.advanced[0]).toMatchObject({ phase: 'signed', intentAt: NOW })
    expect(run.file().payments[0]?.legs[0]?.held).toMatchObject({ phase: 'failed', intentAt: NOW })
  })

  it('is not made for an Ethereum leg, whose nonce says what was sent', async () => {
    const run = launch([signedOn('ethereum')], { advance: failedWith })
    run.runner.resume()
    await run.runner.settled()
    expect(run.executor.advanced[0]?.intentAt).toBeUndefined()
  })

  it('is kept as it was by a leg that already has one, and is not stamped for a leg that was sent', async () => {
    const stamped = paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'broadcast', held: bitcoinHeld({ phase: 'signed', intentAt: NOW - 5_000 }) })] })
    const sent = paymentOf({ id: idAt(2), legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'confirming', held: bitcoinHeld({ phase: 'confirming' }) })] })
    const run = launch([stamped, sent], { advance: failedWith })
    run.runner.resume()
    await run.runner.settled()
    expect(run.executor.advanced.map((state) => state.intentAt)).toEqual([NOW - 5_000, undefined])
  })
})

describe('a payment begun when the file is full', () => {
  it('is refused with the reason, and nothing is dropped, when every payment in the file keeps a send or a swap that is read again', async () => {
    const kept = Array.from({ length: MAX_PAYMENTS }, (_, at) => keptAt(at, at % 2 === 0 ? watchedHeld() : unresolvedHeld()))
    const run = launch(kept, { watch: (state) => state })
    run.runner.resume()
    await run.runner.settled()
    const begun = run.runner.begin(planOf([legOf(true)]))
    expect(begun).toEqual({ ok: false, reason: 'busy', kept: true })
    expect(run.file().payments).toHaveLength(MAX_PAYMENTS)
    expect(run.logs.join('\n')).toMatch(/each keeps a send or a swap that is still read, so none can be dropped/)
    expect(KEPT_FULL_WORDS).toMatch(/Dismiss one in the Payments panel/)
  })

  it('drops the oldest payment that keeps nothing, and says so in the log, when there is one', async () => {
    const plain = paymentOf({ id: idAt(0), legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'failed', stop: 'rejected', sent: 'allowance' })] })
    const kept = Array.from({ length: MAX_PAYMENTS - 1 }, (_, at) => keptAt(at + 1, unresolvedHeld()))
    const run = launch([plain, ...kept], { watch: (state) => state })
    run.runner.resume()
    await run.runner.settled()
    const begun = run.runner.begin(planOf([legOf(true)]))
    expect(begun.ok).toBe(true)
    expect(run.file().payments.some((payment) => (payment as unknown as { id: string }).id === idAt(0))).toBe(false)
    expect(run.logs.join('\n')).toContain(`payment ${idAt(0)} was dropped from the file to make room`)
    await run.runner.settled()
  })
})

describe('a payment refused for a send that may still be mined', () => {
  const shown = (state: LegState): LegState => { const { failure: _words, ending: _end, ...open } = state; return { ...open, phase: 'confirming' } }

  it('reads the kept legs at once, so that the send the network now shows goes on and is paid, and says why the new payment was not made', async () => {
    const run = launch([paymentWith(unresolvedHeld())], {
      start: () => { throw new UnresolvedSendError(true, 'an earlier payment from this address has now been shown by the network') },
      watch: (state, call) => call === 1 ? state : shown(state)
    })
    run.runner.resume()
    await run.runner.settled()
    expect(run.executor.watched).toHaveLength(1)
    const begun = run.runner.begin(planOf([legOf(true)]))
    expect(begun.ok).toBe(true)
    if (begun.ok) expect(await begun.outcome).toBe('failed')
    await run.runner.settled()
    expect(run.executor.watched).toHaveLength(2)
    expect(run.executor.advanced.map((state) => state.phase)).toContain('confirming')
    // The earlier send is paid and leaves no record; the new payment stays, with words that are true.
    const items = run.runner.view().items
    expect(items).toHaveLength(1)
    expect(items[0]?.now).toMatch(/has since been shown by the network, so this one was not made/)
    expect(run.runner.problems()).toMatchObject([{ reason: 'send-arrived' }])
  })

  it('says that nothing proves what became of the earlier send when nothing could be read', async () => {
    const run = launch([paymentWith(unresolvedHeld())], { start: () => { throw new UnresolvedSendError(false, 'nothing proves what became of it') }, watch: (state) => state })
    run.runner.resume()
    await run.runner.settled()
    const begun = run.runner.begin(planOf([legOf(true)]))
    if (begun.ok) expect(await begun.outcome).toBe('failed')
    await run.runner.settled()
    const items = run.runner.view().items
    expect(items.map((item) => item.now).join('\n')).toMatch(/nothing proves what became of it, so this one was not made/)
    expect(run.runner.problems().map((problem) => problem.reason).sort()).toEqual(['may-arrive', 'send-unresolved'])
    expect(endedAs(unresolvedHeld(), 'may-arrive').ending).toBe('may-arrive')
  })
})
