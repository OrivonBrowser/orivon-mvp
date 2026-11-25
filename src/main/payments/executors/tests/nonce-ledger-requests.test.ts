// A hold of a request of a site that nobody has answered: nothing but the person ends it, so a call that meets it is told at once, naming the site, and a hold the chain can
// end is waited for as before.
import { describe, expect, it } from 'vitest'
import { AddressHeldError, HELD_BY_REQUEST_WORDS, HELD_UNSENT_WORDS } from '../executor.js'
import type { RequestHold } from '../executor.js'
import { createNonceLedger, HOLD_WAIT_MS } from '../nonce-ledger.js'

const SHOP = 'https://shop.example'

const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

/** A clock and a timer that a test moves, so that nothing waits in real time. */
function fakeTime (start = 1_000) {
  let now = start
  const pending = new Set<{ readonly at: number, readonly fire: () => void }>()
  return {
    now: () => now,
    after: (ms: number, fire: () => void): (() => void) => {
      const entry = { at: now + ms, fire }
      pending.add(entry)
      return () => { pending.delete(entry) }
    },
    advance (ms: number): void {
      now += ms
      for (const entry of [...pending]) if (entry.at <= now) { pending.delete(entry); entry.fire() }
    }
  }
}

const world = () => {
  const time = fakeTime()
  return { time, ledger: createNonceLedger(time.now, time.after) }
}

/** What a call that begins now is told: the error it ends with, or that it began. */
const toldBy = async (run: Promise<unknown>): Promise<unknown> => await run.then(() => 'began', (caught: unknown) => caught)

describe('a hold of a request of a site that the person has not answered', () => {
  it('is told to a call at once, naming the site, without waiting or telling that it waits', async () => {
    const { time, ledger } = world()
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { awaiting: () => ({ origin: SHOP, elsewhere: false }) })
    const at = time.now()
    const waiting: boolean[] = []
    let began = false
    const caught = await toldBy(ledger.exclusive('k', async () => { began = true }, undefined, (on) => { waiting.push(on) }))
    expect(caught).toBeInstanceOf(AddressHeldError)
    expect(caught).toMatchObject({ kind: 'unavailable', holder: undefined, request: { origin: SHOP, elsewhere: false }, reason: HELD_BY_REQUEST_WORDS })
    expect(time.now()).toBe(at)
    expect(began).toBe(false)
    expect(waiting).toEqual([])
  })

  it('says in its words for the log that the request is in another tab when it is, and names no site', async () => {
    const { ledger } = world()
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { awaiting: () => ({ origin: SHOP, elsewhere: true }) })
    const caught = await toldBy(ledger.exclusive('k', async () => 1)) as AddressHeldError
    expect(caught.request).toEqual({ origin: SHOP, elsewhere: true })
    expect(caught.reason).toBe(`${HELD_BY_REQUEST_WORDS}, in another tab`)
    expect(caught.reason).not.toContain('shop.example')
  })

  it('reads where the request waits each time a call meets it, since the person moves between tabs', async () => {
    const { ledger } = world()
    const request: RequestHold = { origin: SHOP, elsewhere: true }
    let current = request
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { awaiting: () => current })
    expect(((await toldBy(ledger.exclusive('k', async () => 1))) as AddressHeldError).request?.elsewhere).toBe(true)
    current = { origin: SHOP, elsewhere: false }
    expect(((await toldBy(ledger.exclusive('k', async () => 1))) as AddressHeldError).request?.elsewhere).toBe(false)
  })

  it('is told for the lowest nonce that holds one, and the call begins once the hold ends', async () => {
    const { ledger } = world()
    ledger.hold('k', 7, Number.POSITIVE_INFINITY, { awaiting: () => ({ origin: 'https://later.example', elsewhere: false }) })
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { awaiting: () => ({ origin: SHOP, elsewhere: false }) })
    expect(((await toldBy(ledger.exclusive('k', async () => 1))) as AddressHeldError).request?.origin).toBe(SHOP)
    ledger.unhold('k', 5)
    ledger.unhold('k', 7)
    expect(await ledger.exclusive('k', async () => 1)).toBe(1)
  })

  it('is let go of by the chain first: a hold whose probe says a block has the nonce is not told', async () => {
    const { ledger } = world()
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { settled: async () => true, awaiting: () => ({ origin: SHOP, elsewhere: false }) })
    expect(await ledger.exclusive('k', async () => 1)).toBe(1)
    expect(ledger.heldAt('k', 5)).toBe(false)
  })

  it('is not waited for, nor told, once the hold only tracks a sent transaction', async () => {
    const { ledger } = world()
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { passive: true, awaiting: () => ({ origin: SHOP, elsewhere: false }) })
    expect(await ledger.exclusive('k', async () => 1)).toBe(1)
  })

  it('is waited for as before once the request is answered and the hold is of bytes the chain ends: the longest wait, and the old words', async () => {
    const { time, ledger } = world()
    let answered = false
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { txid: '0xaa', awaiting: () => answered ? undefined : { origin: SHOP, elsewhere: false } })
    expect(((await toldBy(ledger.exclusive('k', async () => 1))) as AddressHeldError).request).toBeDefined()
    answered = true
    const run = toldBy(ledger.exclusive('k', async () => 1))
    await later(5)
    time.advance(HOLD_WAIT_MS - 1)
    await later(5)
    time.advance(1)
    const caught = await run as AddressHeldError
    expect(caught).toBeInstanceOf(AddressHeldError)
    expect(caught.request).toBeUndefined()
    expect(caught.reason).toBe(HELD_UNSENT_WORDS)
    expect(caught.holder).toBe('0xaa')
  })
})
