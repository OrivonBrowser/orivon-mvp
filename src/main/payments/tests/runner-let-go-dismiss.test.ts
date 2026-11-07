// What the runner does when a press of Dismiss and a let-go of the address meet on one payment. A press on a payment that is stuck behind a missing number belongs to the
// let-go (the first press shows what it does, the second is acted on after the leg's next step) and is never a Dismiss of the payment; a Dismiss that is taken drops the
// payment with its driver, and a step of it that was in flight is let go again, so that nothing is let go of the address afterwards for a payment that is gone.
import { describe, expect, it } from 'vitest'
import type { LegState } from '../executors/executor.js'
import type { HoldNote, NonceLedger } from '../executors/nonce-ledger.js'
import { legOf, NOW, PAYEE, paymentOf, storedLeg } from './payments-fixture.js'
import { bitcoinHeld, ID, launch, TXID } from './runner-launch.js'

const tried = (): LegState => bitcoinHeld({ phase: 'signed', broadcastAt: NOW, intentAt: NOW - 5 })
/** The runner's poll wait, which takes a moment, so a leg that answers at once is not followed in a tight loop. */
const delay = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 1)) }
const live = () => paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), destination: PAYEE, state: 'broadcast', held: tried() })] })

/** The ledger as the runner reads it: what is known of each transaction, and the ones the person let go. */
function ledger (notes: Map<string, HoldNote>) {
  const letGone: string[] = []
  const holds: Pick<NonceLedger, 'holdOn' | 'letGo'> = { holdOn: (txid) => notes.get(txid), letGo: (txid) => { letGone.push(txid) } }
  return { holds, letGone }
}

/** A step of the leg that waits on a node until the test lets it answer. */
function pending () {
  let open: () => void = () => {}
  let reach: () => void = () => {}
  return {
    answer: new Promise<void>((resolve) => { open = resolve }),
    reached: new Promise<void>((resolve) => { reach = resolve }),
    open: () => { open() },
    reach: () => { reach() }
  }
}

describe('a send that was tried, that no node shows, and whose payment is stuck behind a missing number', () => {
  it('is let go of its address by two presses and followed on, never dismissed: the first press is the let-go\'s, and the payment, its send and its site stay as they were', async () => {
    const { holds, letGone } = ledger(new Map([[TXID, { missing: 4 }]]))
    const step = pending()
    const run = launch([live()], {}, { holds, delay })
    run.executor.advance = async (state) => { run.executor.advanced.push(state); step.reach(); await step.answer; return { ...state, phase: 'broadcast', broadcastAt: NOW + 1 } }
    run.runner.resume()
    await step.reached
    expect(run.runner.dismiss(ID)).toBe(true)
    expect(run.runner.view().items[0]).toMatchObject({ status: 'active', now: expect.stringContaining('Press Dismiss again') })
    expect(run.runner.dismiss(ID)).toBe(true)
    expect(run.executor.released).toEqual([])
    expect(run.file().payments).toHaveLength(1)
    expect(letGone).toEqual([])
    step.open()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(letGone).toEqual([TXID])
    expect(run.executor.released).toEqual([])
    expect(run.file().payments).toHaveLength(1)
    run.runner.stop()
  })

  it('is dropped by a Dismiss that is taken while the second press waits for the step in flight: the step is let go again when it answers, and the address is not let go of for a payment that is gone', async () => {
    const notes = new Map<string, HoldNote>([[TXID, { missing: 4 }]])
    const { holds, letGone } = ledger(notes)
    const step = pending()
    const run = launch([live()], {}, { holds, delay })
    run.executor.advance = async (state) => { run.executor.advanced.push(state); step.reach(); await step.answer; return { ...state, phase: 'broadcast', broadcastAt: NOW + 1 } }
    run.runner.resume()
    await step.reached
    run.runner.dismiss(ID)
    run.runner.dismiss(ID)
    // The number it waited behind is taken meanwhile, so the next press is a Dismiss of a send that was tried.
    notes.delete(TXID)
    expect(run.runner.dismiss(ID)).toBe(true)
    expect(run.file().payments).toEqual([])
    step.open()
    await run.runner.settled()
    expect(letGone).toEqual([])
    expect(run.executor.released.map((state) => state.broadcastAt)).toEqual([NOW, NOW + 1])
    expect(run.executor.dismissed).toEqual(run.executor.released)
    expect(run.runner.view().items).toEqual([])
  })
})
