// The transaction a site holds an address by, as the panel offers to let go of it: only while a payment waits for the hold.
import { describe, expect, it } from 'vitest'
import type { HoldNote } from '../executors/place-ledger.js'
import { siteHoldOf } from '../payment-holds.js'

const SITE_TX = `0x${'5e'.repeat(32)}`

describe('the hold of a site\'s transaction that a payment can be let go of', () => {
  const notes = (note: HoldNote | undefined) => ({ holdOn: (txid: string): HoldNote | undefined => txid === SITE_TX ? note : undefined })

  it('is the transaction the payment waited for, while the ledger holds the address for it', () => {
    expect(siteHoldOf([], SITE_TX, notes({}))).toBe(SITE_TX)
  })

  it('is none once the hold is over, or for a payment that waited for nothing', () => {
    expect(siteHoldOf([], SITE_TX, notes(undefined))).toBeUndefined()
    expect(siteHoldOf([], undefined, notes({}))).toBeUndefined()
    expect(siteHoldOf([], SITE_TX, undefined)).toBeUndefined()
  })

  it('is none when the hold only tracks a sent transaction, which no payment waits for and whose nonce a Let go would hand to the payments', () => {
    expect(siteHoldOf([], SITE_TX, notes({ passive: true }))).toBeUndefined()
  })
})
