// What the nonce ledger does when the person lets go of a transaction that waited behind a missing nonce: the address is let go, the payment is not. The transaction may
// still be mined, so no later hold renews its place and no later nonce is given out on it.
import { describe, expect, it } from 'vitest'
import { createPlaceLedger, GAP_AFTER_MS } from '../place-ledger.js'

/** A clock the test moves. */
function fakeTime (start = 1_000) {
  let now = start
  return { now: () => now, advance: (ms: number): void => { now += ms } }
}

/** A ledger with a transaction `0xbb` at nonce 7 that has waited behind a missing nonce 5 for long. */
function stuck () {
  const time = fakeTime()
  const ledger = createPlaceLedger(time.now)
  ledger.take('k', 7)
  ledger.hold('k', 7, time.now() + 86_400_000, { txid: '0xbb' })
  ledger.behind('k', 7, 5)
  time.advance(GAP_AFTER_MS)
  return { time, ledger }
}

const floorOf = async (ledger: ReturnType<typeof createPlaceLedger>): Promise<number> => await ledger.exclusive('k', async (floor) => floor)

describe('a transaction the person let go while it waited behind a missing nonce', () => {
  it('is not held again by the next step of its leg, so the address stays free', async () => {
    const { time, ledger } = stuck()
    ledger.letGo('0xbb')
    ledger.hold('k', 7, time.now() + 86_400_000, { txid: '0xbb' })
    expect(ledger.heldAt('k', 7)).toBe(true)
    expect(await floorOf(ledger)).toBe(5)
  })

  it('is told by its id as let go, with the nonce it waited behind', () => {
    const { ledger } = stuck()
    expect(ledger.holdOn('0xbb')).toEqual({ missing: 5 })
    ledger.letGo('0xbb')
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 5 })
  })

  it('is told the number the chain\'s count stands at while it waits there, and that nothing is left to send once a transaction of the address is on it', () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    ledger.behind('k', 7, 6)
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 6 })
    ledger.behind('k', 7, undefined)
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 6, taken: true })
    ledger.behind('k', 7, 8)
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 8 })
  })

  it('is told apart when it is first in line, with nothing of the address ahead of it, from when other transactions are taken ahead of it', () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    ledger.behind('k', 7, undefined, false)
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 5, taken: true })
    ledger.behind('k', 7, undefined, true)
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 5, taken: true, first: true })
    ledger.behind('k', 7, undefined)
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 5, taken: true })
    ledger.behind('k', 7, undefined, true)
    ledger.behind('k', 7, 6)
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 6 })
  })

  it('names the nonces it may still be mined at, its own first and then those of its leg signed before it, and none when it was not let go', () => {
    const { ledger } = stuck()
    expect(ledger.letGoPlaces('0xbb')).toEqual([])
    ledger.letGo('0xbb', undefined, [6])
    expect(ledger.letGoPlaces('0xbb')).toEqual([7, 6])
    ledger.unhold('k', 7, '0xbb')
    expect(ledger.letGoPlaces('0xbb')).toEqual([])
  })

  it('keeps its nonce spoken for: the nonces before it are given out, and the next one after them is past it', async () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    expect(await floorOf(ledger)).toBe(5)
    ledger.take('k', 5)
    expect(await floorOf(ledger)).toBe(6)
    ledger.take('k', 6)
    expect(await floorOf(ledger)).toBe(8)
  })

  it('is still known at its nonce, so a payment behind it is not said to wait for a missing transaction', () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    expect(ledger.heldAt('k', 7)).toBe(true)
    expect(ledger.heldAt('k', 6)).toBe(false)
  })

  it('gives its nonce back when its leg ends dropped, and lets go of the memory when a block shows it', async () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    ledger.take('k', 5)
    ledger.take('k', 6)
    // The executor of a dropped leg gives the nonce back, then the leg's step lets the hold go.
    ledger.release('k', 7)
    ledger.unhold('k', 7, '0xbb')
    expect(await floorOf(ledger)).toBe(7)
    expect(ledger.holdOn('0xbb')).toBeUndefined()
    expect(ledger.heldAt('k', 7)).toBe(false)
  })

  it('gives a nonce taken in front of it back, past it, when that payment was refused', async () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    ledger.take('k', 5)
    ledger.take('k', 6)
    ledger.release('k', 6)
    expect(await floorOf(ledger)).toBe(6)
    ledger.take('k', 6)
    ledger.release('k', 6)
    ledger.release('k', 5)
    expect(await floorOf(ledger)).toBe(5)
  })

  it('does not put the floor back under another hold on or past the missing nonce', async () => {
    const { time, ledger } = stuck()
    ledger.take('k', 9)
    ledger.hold('k', 9, time.now() + 86_400_000, { txid: '0xcc' })
    ledger.letGo('0xbb')
    ledger.unhold('k', 9)
    expect(await floorOf(ledger)).toBe(10)
  })

  it('keeps the nonce of an earlier transaction of its leg spoken for as well, when the leg goes on', async () => {
    const time = fakeTime()
    const ledger = createPlaceLedger(time.now)
    ledger.take('k', 4)
    ledger.hold('k', 4, time.now() + 86_400_000, { txid: '0xaa' })
    ledger.take('k', 5)
    ledger.hold('k', 5, time.now() + 86_400_000, { txid: '0xbb' })
    ledger.behind('k', 5, 3)
    time.advance(GAP_AFTER_MS)
    ledger.letGo('0xaa', 3)
    expect(ledger.holdOn('0xaa')).toEqual({ letGo: 3 })
    ledger.letGo('0xbb')
    expect(await floorOf(ledger)).toBe(3)
    ledger.take('k', 3)
    expect(await floorOf(ledger)).toBe(6)
  })

  it('lets a payment that is not behind a missing nonce be let go as before: its nonce goes back and nothing is followed', async () => {
    const ledger = createPlaceLedger()
    ledger.take('k', 5)
    ledger.hold('k', 5, ledger.now() + 600_000, { txid: '0xaa' })
    ledger.letGo('0xaa')
    expect(ledger.holdOn('0xaa')).toBeUndefined()
    expect(ledger.heldAt('k', 5)).toBe(false)
    expect(await floorOf(ledger)).toBe(5)
  })

  it('remembers a bounded number of them, newest kept', () => {
    const time = fakeTime()
    const ledger = createPlaceLedger(time.now)
    for (let at = 0; at < 100; at += 1) {
      ledger.take('k', at + 10)
      ledger.hold('k', at + 10, time.now() + 86_400_000, { txid: `0x${String(at)}` })
      ledger.behind('k', at + 10, 3)
    }
    time.advance(GAP_AFTER_MS)
    for (let at = 0; at < 100; at += 1) ledger.letGo(`0x${String(at)}`)
    expect(ledger.holdOn('0x99')).toEqual({ letGo: 3 })
    expect(ledger.holdOn('0x0')).toBeUndefined()
  })
})

describe('a nonce a payment chooses, read through the ledger', () => {
  it('is moved past every nonce a transaction let go may still be mined at, and left as it is anywhere else', () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    expect(ledger.free('k', 5)).toBe(5)
    expect(ledger.free('k', 6)).toBe(6)
    expect(ledger.free('k', 7)).toBe(8)
    expect(ledger.free('k', 8)).toBe(8)
    expect(ledger.free('other', 7)).toBe(7)
  })

  it('passes a run of them, and is the nonce the chain\'s count reaches while the floor is still below it', async () => {
    const { time, ledger } = stuck()
    ledger.take('k', 8)
    ledger.hold('k', 8, time.now() + 86_400_000, { txid: '0xcc' })
    ledger.behind('k', 8, 5)
    time.advance(GAP_AFTER_MS)
    ledger.letGo('0xbb')
    ledger.letGo('0xcc')
    const count = 7
    expect(Math.max(count, await floorOf(ledger))).toBe(7)
    expect(ledger.free('k', Math.max(count, await floorOf(ledger)))).toBe(9)
  })
})

describe('an unhold at the nonce of a transaction the person let go', () => {
  it('keeps the entry of that transaction when another transaction, or none is named, lets go of the nonce', () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    ledger.unhold('k', 7, '0xother')
    ledger.unhold('k', 7)
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 5 })
    expect(ledger.heldAt('k', 7)).toBe(true)
    expect(ledger.free('k', 7)).toBe(8)
  })

  it('ends the entry of the transaction it names, and only at its own nonce and address', () => {
    const { ledger } = stuck()
    ledger.letGo('0xbb')
    ledger.unhold('k', 8, '0xbb')
    ledger.unhold('elsewhere', 7, '0xbb')
    expect(ledger.holdOn('0xbb')).toEqual({ letGo: 5 })
    ledger.unhold('k', 7, '0xbb')
    expect(ledger.holdOn('0xbb')).toBeUndefined()
    expect(ledger.free('k', 7)).toBe(7)
  })
})

describe('a transaction let go together with the earlier ones of its leg', () => {
  it('keeps the nonces named with it spoken for as well, and ends them with it', async () => {
    const time = fakeTime()
    const ledger = createPlaceLedger(time.now)
    ledger.take('k', 7)
    ledger.hold('k', 7, time.now() + 86_400_000, { txid: '0xbb' })
    ledger.behind('k', 7, 5)
    time.advance(GAP_AFTER_MS)
    ledger.letGo('0xbb', undefined, [6])
    expect(ledger.heldAt('k', 6)).toBe(true)
    expect(await floorOf(ledger)).toBe(5)
    ledger.take('k', 5)
    expect(await floorOf(ledger)).toBe(8)
    expect(ledger.free('k', 6)).toBe(8)
    ledger.unhold('k', 7, '0xbb')
    expect(ledger.free('k', 6)).toBe(6)
    expect(ledger.heldAt('k', 6)).toBe(false)
  })
})

describe('a transaction the person let go while a sent transaction of a site is tracked above the missing nonce', () => {
  /** A site's transaction at nonce 8, sent and in a pool, tracked by a passive hold, and a payment at 9 stuck behind the missing 7. */
  function stuckBelowASite () {
    const time = fakeTime()
    const ledger = createPlaceLedger(time.now)
    ledger.take('k', 8)
    ledger.hold('k', 8, time.now() + 86_400_000, { txid: '0xsite', passive: true })
    ledger.take('k', 9)
    ledger.hold('k', 9, time.now() + 86_400_000, { txid: '0xbb' })
    ledger.behind('k', 9, 7)
    time.advance(GAP_AFTER_MS)
    return { time, ledger }
  }

  it('puts the floor back to the missing nonce all the same: a passive hold is no payment to keep the floor above it', async () => {
    const { ledger } = stuckBelowASite()
    ledger.letGo('0xbb')
    expect(await floorOf(ledger)).toBe(7)
    ledger.take('k', 7)
    expect(await floorOf(ledger)).toBe(10)
  })

  it('still keeps the floor where it is for a hold that a payment waits for above the missing nonce', () => {
    const { time, ledger } = stuckBelowASite()
    ledger.hold('k', 10, time.now() + 86_400_000, { txid: '0xcc' })
    ledger.take('k', 10)
    ledger.letGo('0xbb')
    expect(ledger.floorOf('k')).toBe(11)
  })
})

describe('a hold that only tracks a sent transaction, when the person lets go of it', () => {
  it('ends without giving its nonce back, which the network took, though it is the last one taken', async () => {
    const time = fakeTime()
    const ledger = createPlaceLedger(time.now)
    ledger.take('k', 7)
    ledger.hold('k', 7, time.now() + 86_400_000, { txid: '0xsite', passive: true })
    ledger.letGo('0xsite')
    expect(ledger.heldAt('k', 7)).toBe(false)
    expect(await floorOf(ledger)).toBe(8)
  })

  it('gives the nonce back of a hold a payment waits for, as before', async () => {
    const time = fakeTime()
    const ledger = createPlaceLedger(time.now)
    ledger.take('k', 7)
    ledger.hold('k', 7, time.now() + 86_400_000, { txid: '0xsigned' })
    ledger.letGo('0xsigned')
    expect(await floorOf(ledger)).toBe(7)
  })
})
