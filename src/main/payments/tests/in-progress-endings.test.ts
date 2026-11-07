// A leg keeps the code it ended with and the stamp of its intent to send, and a record written with only the words of an end is read as the end those words stood for.
import { describe, expect, it } from 'vitest'
import { ENDINGS } from '../executors/executor.js'
import type { Ending } from '../executors/executor.js'
import { fileText, readFile, readHeld } from '../in-progress-model.js'
import { heldOf, legOf, paymentOf, storedLeg } from './payments-fixture.js'

const KNOWN = new Set(['fake'])
const written = (over: Record<string, unknown>): unknown => ({ ...JSON.parse(JSON.stringify(heldOf({ network: 'bitcoin', phase: 'failed' }))) as object, ...over })

/** The words each end was written with, as they were kept in a file: a record that has them and no code is read as that end. */
const KEPT_WORDS: ReadonlyArray<readonly [Ending, string]> = [
  ['superseded', 'a coin it spends was spent by another transaction that a block has, so it can no longer be mined'],
  ['may-arrive', 'the network did not show the transaction for three days; it may still arrive, and if it does it is this payment'],
  ['watched-lockup', 'the coins were not on the chain three days after they were last seen; the swap is kept and watched, and the coins are taken back if they appear'],
  ['lockup-refunded', 'a refund signed with this wallet\'s key took the coins of the lockup back; the watch has ended'],
  ['lockup-spent-elsewhere', 'the coins of the lockup were spent by a transaction that shows neither the preimage of the invoice nor this wallet\'s refund (the service may have taken them another way); the watch has ended'],
  ['watched-lockup', 'the coins were not on the chain three days after they were last seen; the swap is kept, but Orivon no longer watches it']
]

describe('the code a leg ended with, and the stamp of its intent to send', () => {
  it('are read back as they were written', () => {
    const held = heldOf({ network: 'bitcoin', phase: 'failed', ending: 'may-arrive', failure: 'words', intentAt: 1_799_999_000_000 })
    const payment = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'network-failed', held })] })
    expect(readFile(fileText([payment]), KNOWN).payments).toEqual([payment])
  })

  it('make a record unreadable when the code is not one this version names, or the stamp is not a time', () => {
    expect(readHeld(written({ ending: 'may-arrive' }), KNOWN)).toMatchObject({ ending: 'may-arrive' })
    expect(readHeld(written({ ending: 'a service said this' }), KNOWN)).toBeUndefined()
    expect(readHeld(written({ intentAt: -1 }), KNOWN)).toBeUndefined()
    expect(readHeld(written({ intentAt: 'now' }), KNOWN)).toBeUndefined()
    expect(readHeld(written({ intentAt: 1_799_999_000_000 }), KNOWN)).toMatchObject({ intentAt: 1_799_999_000_000 })
  })

  it.each(KEPT_WORDS)('are read from the words of a record written without them, for %s', (ending, failure) => {
    expect(ENDINGS).toContain(ending)
    expect(readHeld(written({ failure }), KNOWN)).toMatchObject({ phase: 'failed', failure, ending })
  })

  it.each(KEPT_WORDS)('a payment whose leg kept its end only as words is read, not kept unread, and is written with the code, for %s', (ending, failure) => {
    const held = heldOf({ network: 'bitcoin', phase: 'failed', failure })
    const payment = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'network-failed', held })] })
    const read = readFile(fileText([payment]), KNOWN)
    expect(read.layout.kept).toEqual([])
    expect(read.payments).toHaveLength(1)
    expect(read.payments[0]?.legs[0]?.held).toMatchObject({ failure, ending })
    expect(readFile(fileText(read.payments), KNOWN).payments).toEqual(read.payments)
  })

  it('give a failed leg with other words no end, and a leg that is not failed none either', () => {
    expect(readHeld(written({ failure: 'the swap lapsed before the coins were locked' }), KNOWN)).not.toHaveProperty('ending')
    for (const [, failure] of KEPT_WORDS) expect(readHeld(written({ phase: 'confirming', failure }), KNOWN)).not.toHaveProperty('ending')
  })

  it('keep the mark of a send that a node showed after the site was told it failed, and refuse any other value of it', () => {
    expect(readHeld(written({ phase: 'confirming', arrivedLate: true }), KNOWN)).toMatchObject({ phase: 'confirming', arrivedLate: true })
    expect(readHeld(written({ phase: 'confirming' }), KNOWN)).not.toHaveProperty('arrivedLate')
    expect(readHeld(written({ phase: 'confirming', arrivedLate: false }), KNOWN)).toBeUndefined()
    expect(readHeld(written({ phase: 'confirming', arrivedLate: 'yes' }), KNOWN)).toBeUndefined()
  })

  it('keep the code over the words when a record has both', () => {
    expect(readHeld(written({ failure: KEPT_WORDS[0]?.[1], ending: 'watched-lockup' }), KNOWN)).toMatchObject({ ending: 'watched-lockup' })
  })
})
