// What the nonce ledger does when the person lets go of a transaction that waited behind a missing nonce: the address is let go, the payment is not. The transaction may
// still be mined, so no later hold renews its place and no later nonce is given out on it.
import { describe, expect, it } from 'vitest'
import { createNonceLedger, GAP_AFTER_MS } from '../nonce-ledger.js'

/** A clock the test moves. */
function fakeTime (start = 1_000) {
  let now = start
  return { now: () => now, advance: (ms: number): void => { now += ms } }
}

/** A ledger with a transaction `0xbb` at nonce 7 that has waited behind a missing nonce 5 for long. */
function stuck () {
  const time = fakeTime()
  const ledger = createNonceLedger(time.now)
  ledger.take('k', 7)
  ledger.hold('k', 7, time.now() + 86_400_000, { txid: '0xbb' })
  ledger.behind('k', 7, 5)
  time.advance(GAP_AFTER_MS)
  return { time, ledger }
}

const floorOf = async (ledger: ReturnType<typeof createNonceLedger>): Promise<number> => await ledger.exclusive('k', async (floor) => floor)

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
    ledger.unhold('k', 7)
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
    const ledger = createNonceLedger(time.now)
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
    const ledger = createNonceLedger()
    ledger.take('k', 5)
    ledger.hold('k', 5, ledger.now() + 600_000, { txid: '0xaa' })
    ledger.letGo('0xaa')
    expect(ledger.holdOn('0xaa')).toBeUndefined()
    expect(ledger.heldAt('k', 5)).toBe(false)
    expect(await floorOf(ledger)).toBe(5)
  })

  it('remembers a bounded number of them, newest kept', () => {
    const time = fakeTime()
    const ledger = createNonceLedger(time.now)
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
