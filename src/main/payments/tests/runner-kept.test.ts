// The runner keeps the legs it reads again: a Bitcoin leg's intent to send is on disk before the first send, a payment that keeps a send is never dropped to make
// room, and a payment refused for a send that may still be mined reads that send at once, so that one the network now shows goes on.
import { chmodSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { KEPT_FULL_WORDS } from '../ask-payment.js'
import { endedAs, UnresolvedSendError } from '../executors/executor.js'
import { NOT_REPLACING_REFUSAL, UNRESOLVED_REFUSAL } from '../executors/unresolved-sends.js'
import type { LegState } from '../executors/executor.js'
import { MAX_PAYMENTS } from '../in-progress-model.js'
import { heldOf, legOf, NOW, PAYEE, paymentOf, planOf, storedLeg } from './payments-fixture.js'
import { bitcoinHeld, ID, launch, paymentWith, unresolvedHeld } from './runner-launch.js'

/** What an executor answers when the network refused the send: the leg is over. */
const failedWith = (state: LegState): LegState => ({ ...state, phase: 'failed', failure: 'the network did not accept the payment' })

const idAt = (at: number): string => `00000000000000${at.toString(16).padStart(2, '0')}`

/** A payment that failed and is kept: a send that may still arrive. */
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

describe('the intent to send, when the disk refuses it', () => {
  it('is restored in memory, so that the next poll sends nothing until the intent is on disk', async () => {
    const stamped = paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'broadcast', held: bitcoinHeld({ phase: 'signed' }) })] })
    const probe: { file?: () => ReturnType<ReturnType<typeof launch>['file']>, dir?: string } = {}
    const onDisk: Array<number | undefined> = []
    let polls = 0
    const run = launch([stamped], { advance: (state, call) => {
      onDisk.push(probe.file?.().payments[0]?.legs[0]?.held?.intentAt)
      return call > 1 ? { ...state, phase: 'failed', failure: 'the network did not accept the payment' } : { ...state, phase: 'broadcast' }
    } }, { delay: async () => {
      polls += 1
      if (polls === 3 && probe.dir !== undefined) chmodSync(probe.dir, 0o700)
      await Promise.resolve()
    } })
    probe.file = run.file
    probe.dir = run.dir
    chmodSync(run.dir, 0o500)
    try {
      run.runner.resume()
      await run.runner.settled()
    } finally {
      chmodSync(run.dir, 0o700)
    }
    expect(onDisk[0]).toBe(NOW)
    expect(onDisk.every((intent) => intent !== undefined)).toBe(true)
    expect(polls).toBeGreaterThanOrEqual(3)
    expect(run.logs.join('\n')).toMatch(/could not be saved/)
  })
})

describe('a payment begun when the file is full', () => {
  it('is refused with the reason, and nothing is dropped, when every payment in the file keeps a send that is read again', async () => {
    const kept = Array.from({ length: MAX_PAYMENTS }, (_, at) => keptAt(at, unresolvedHeld()))
    const run = launch(kept, { watch: (state) => state })
    run.runner.resume()
    await run.runner.settled()
    const begun = run.runner.begin(planOf([legOf(true)]))
    expect(begun).toEqual({ ok: false, reason: 'busy', kept: true })
    expect(run.file().payments).toHaveLength(MAX_PAYMENTS)
    expect(run.logs.join('\n')).toMatch(/none can be dropped to make room: each is running, was let go, keeps a send that is still read, or tells the person something/)
    expect(KEPT_FULL_WORDS).toMatch(/Dismiss one in the Payments panel/)
  })

  it('drops the oldest payment that keeps nothing, and says so in the log, when there is one', async () => {
    const plain = paymentOf({ id: idAt(0), legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'failed', stop: 'rejected' })] })
    const kept = Array.from({ length: MAX_PAYMENTS - 1 }, (_, at) => keptAt(at + 1, unresolvedHeld()))
    // Not resumed: a record that tells nothing is removed when it is settled at the launch, so one that is still in the file at this moment is one that nothing has settled yet.
    const run = launch([plain, ...kept], { watch: (state) => state })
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
    expect(items.map((item) => item.now).join('\n')).toMatch(/has not shown what became of it, and this one could not be made so that only one of the two can be mined, so it was not made/)
    expect(run.runner.problems().map((problem) => problem.reason).sort()).toEqual(['may-arrive', 'send-unresolved'])
    expect(endedAs(unresolvedHeld(), 'may-arrive').ending).toBe('may-arrive')
  })
})

describe('a payment refused because the earlier send cannot be replaced', () => {
  it.each([
    ['its coins cannot pay this one', UNRESOLVED_REFUSAL],
    ['the wallet would pay it from other coins', NOT_REPLACING_REFUSAL]
  ])('keeps a record that tells the person why, with the way out, when %s', async (_name, reason) => {
    const run = launch([paymentWith(unresolvedHeld())], { start: () => { throw new UnresolvedSendError(false, reason) }, watch: (state) => state })
    run.runner.resume()
    await run.runner.settled()
    const begun = run.runner.begin(planOf([legOf(true)]))
    if (begun.ok) expect(await begun.outcome).toBe('failed')
    await run.runner.settled()
    const refused = run.runner.view().items.find((item) => item.id !== ID)
    expect(refused).toMatchObject({ status: 'stopped', actions: ['dismiss'] })
    expect(refused?.now).toMatch(/Dismiss the earlier payment to pay again/)
    expect(run.runner.problems().map((problem) => problem.reason).sort()).toEqual(['may-arrive', 'send-unresolved'])
    expect(run.logs.join('\n')).toContain(reason)
    expect(run.file().payments).toHaveLength(2)
  })
})

describe('a send the site was told had failed, shown by a node afterwards', () => {
  const late = (state: LegState): LegState => { const { failure: _words, ending: _end, ...open } = state; return { ...open, phase: 'confirming', arrivedLate: true } }
  const paid = (state: LegState): LegState => ({ ...state, phase: 'done', delivered: state.expected.amount })

  it('is kept in the panel with words that say it was paid, not deleted, and the person dismisses it', async () => {
    const run = launch([paymentWith(unresolvedHeld())], { watch: late, advance: paid })
    run.runner.resume()
    await run.runner.settled()
    expect(run.file().payments).toHaveLength(1)
    expect(run.file().payments[0]?.legs[0]).toMatchObject({ state: 'done', held: { arrivedLate: true } })
    const [item] = run.runner.view().items
    expect(item).toMatchObject({ status: 'done', actions: ['dismiss'] })
    expect(item?.now).toMatch(/after the site was told it had failed/)
    expect(run.runner.problems()).toMatchObject([{ paymentId: ID, reason: 'paid-late' }])
    expect(run.logs.join('\n')).toMatch(/was paid after the site was told it had failed/)
    expect(run.runner.dismiss(ID)).toBe(true)
    expect(run.file().payments).toEqual([])
  })

  it('keeps the record of one paid on a node\'s word that nobody could check, says so, and lets the person dismiss it', async () => {
    const going = paymentWith(bitcoinHeld({ phase: 'confirming' }))
    const run = launch([{ ...going, legs: going.legs.map(({ stop: _stop, ...leg }) => ({ ...leg, state: 'confirming' as const })) }], { advance: (state) => ({ ...paid(state), unchecked: true }) })
    run.runner.resume()
    await run.runner.settled()
    const [item] = run.runner.view().items
    expect(item).toMatchObject({ status: 'done', actions: ['dismiss'] })
    expect(item?.now).toBe('Done: a node says this payment is in a block and went through. Orivon could not check it, because the block is too old.')
    expect(run.logs.join('\n')).toMatch(/was paid by the word of a node/)
    const next = launch(run.file().payments as unknown as Parameters<typeof launch>[0], { advance: (state) => state })
    next.runner.resume()
    await next.runner.settled()
    expect(next.runner.view().items[0]).toMatchObject({ status: 'done', now: item?.now })
    expect(run.runner.dismiss(ID)).toBe(true)
    expect(run.file().payments).toEqual([])
  })

  it('says, while it is confirming, that it is going on and that the site was told it failed', async () => {
    const stopper: { stop?: () => void } = {}
    const run = launch([paymentWith(unresolvedHeld())], { watch: late, advance: (state) => state }, { delay: async () => { stopper.stop?.() } })
    stopper.stop = () => { run.runner.stop() }
    run.runner.resume()
    await run.runner.settled()
    const [item] = run.runner.view().items
    expect(item).toMatchObject({ status: 'active' })
    expect(item?.now).toMatch(/which the site was told had failed/)
    expect(run.runner.problems()).toMatchObject([{ paymentId: ID, reason: 'paid-late' }])
  })

  it('is still kept at the next launch, and is not dropped to make room for a new payment', async () => {
    const paidLate = { ...paymentWith({ ...paid(late(unresolvedHeld())) }), id: idAt(0) }
    const done = { ...paidLate, legs: paidLate.legs.map(({ stop: _stop, ...leg }) => ({ ...leg, state: 'done' as const })) }
    const others = Array.from({ length: MAX_PAYMENTS - 1 }, (_, at) => keptAt(at + 1, unresolvedHeld()))
    const run = launch([done, ...others], { watch: (state) => state })
    run.runner.resume()
    await run.runner.settled()
    expect(run.runner.view().items.some((item) => item.id === idAt(0) && item.status === 'done')).toBe(true)
    expect(run.runner.begin(planOf([legOf(true)]))).toEqual({ ok: false, reason: 'busy', kept: true })
    expect(run.file().payments).toHaveLength(MAX_PAYMENTS)
  })
})
