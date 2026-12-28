// A hold of a request of a site that nobody has answered: nothing but the person ends it, so a payment that meets it is told at once, naming the site, and a call that is `patient`
// (a site's own transaction) waits for it with no clock; a hold the chain can end is waited for as before.
import { describe, expect, it } from 'vitest'
import { AddressHeldError, HELD_BY_REQUEST_WORDS, HELD_BY_SIGNING_WORDS, HELD_UNSENT_WORDS } from '../executor.js'
import type { RequestHold } from '../executor.js'
import { createPlaceLedger, HOLD_WAIT_MS, PROBE_EVERY_MS } from '../place-ledger.js'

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
  return { time, ledger: createPlaceLedger(time.now, time.after) }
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

/** A ledger whose timers are recorded, so that a test can tell what a wait armed. */
const recording = () => {
  const time = fakeTime()
  const delays: number[] = []
  const after = (ms: number, fire: () => void): (() => void) => { delays.push(ms); return time.after(ms, fire) }
  return { time, delays, ledger: createPlaceLedger(time.now, after) }
}

describe('a patient call behind a request of a site that the person has not answered', () => {
  const request: RequestHold = { origin: SHOP, elsewhere: false }

  it('waits for it with no clock and no timer, however long the person takes, and begins the moment the hold ends, having been told what it waits for', async () => {
    const { time, delays, ledger } = recording()
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { awaiting: () => request })
    const told: unknown[] = []
    let ran = false
    const run = ledger.exclusive('k', async () => { ran = true; return 'ran' }, undefined, (on, holder, asked) => { told.push([on, holder, asked?.origin]) }, true)
    await later(5)
    time.advance(10 * HOLD_WAIT_MS)
    await later(5)
    expect(ran).toBe(false)
    expect(delays).toEqual([])
    expect(told).toEqual([[true, undefined, SHOP]])
    ledger.unhold('k', 5)
    expect(await run).toBe('ran')
    expect(told).toEqual([[true, undefined, SHOP], [false, undefined, undefined]])
  })

  it('asks the chain as often as any wait does while it waits, and arms nothing longer than that', async () => {
    const { time, delays, ledger } = recording()
    let asked = 0
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { settled: async () => { asked += 1; return false }, awaiting: () => request })
    const run = ledger.exclusive('k', async () => 'ran', undefined, undefined, true)
    for (let step = 0; step < 3; step += 1) {
      await later(5)
      time.advance(PROBE_EVERY_MS)
    }
    await later(5)
    expect(asked).toBeGreaterThanOrEqual(3)
    expect([...new Set(delays)]).toEqual([PROBE_EVERY_MS])
    ledger.unhold('k', 5)
    expect(await run).toBe('ran')
  })

  it('ends with its signal while it waits, and takes nothing', async () => {
    const { ledger } = world()
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { awaiting: () => request })
    const gone = new AbortController()
    let ran = false
    const run = toldBy(ledger.exclusive('k', async () => { ran = true }, gone.signal, undefined, true))
    await later(5)
    gone.abort()
    expect(await run).toMatchObject({ kind: 'unavailable' })
    expect(ran).toBe(false)
    expect(ledger.heldAt('k', 5)).toBe(true)
  })

  it('counts the two minutes of a hold the chain ends from the end of the wait for the request, and ends them with the old words', async () => {
    const { time, ledger } = world()
    let answered = false
    const hold = (): void => { ledger.hold('k', 5, Number.POSITIVE_INFINITY, { txid: '0xaa', awaiting: () => answered ? undefined : request }) }
    hold()
    let ended = false
    const run = toldBy(ledger.exclusive('k', async () => 1, undefined, undefined, true)).then((result) => { ended = true; return result })
    await later(5)
    time.advance(10 * HOLD_WAIT_MS)
    await later(5)
    expect(ended).toBe(false)
    answered = true
    hold()
    await later(5)
    time.advance(HOLD_WAIT_MS - 1)
    await later(5)
    expect(ended).toBe(false)
    time.advance(1)
    const caught = await run as AddressHeldError
    expect(caught).toBeInstanceOf(AddressHeldError)
    expect(caught.request).toBeUndefined()
    expect(caught.reason).toBe(HELD_UNSENT_WORDS)
    expect(caught.holder).toBe('0xaa')
  })

  it('waits behind the runs ahead of it with no clock either, and begins when they end', async () => {
    const { time, ledger } = world()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const first = ledger.exclusive('k', async () => { await gate })
    const second = ledger.exclusive('k', async () => 'ran', undefined, undefined, true)
    await later(5)
    time.advance(10 * HOLD_WAIT_MS)
    await later(5)
    release()
    await first
    expect(await second).toBe('ran')
  })

  it('has a payment queued behind it told of the request at once, naming the site, rather than made to wait out its two minutes', async () => {
    const { time, ledger } = world()
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { awaiting: () => request })
    const site = ledger.exclusive('k', async () => 'ran', undefined, undefined, true)
    await later(5)
    const at = time.now()
    const caught = await toldBy(ledger.exclusive('k', async () => 1)) as AddressHeldError
    expect(caught).toBeInstanceOf(AddressHeldError)
    expect(caught.request).toEqual(request)
    expect(time.now()).toBe(at)
    ledger.unhold('k', 5)
    expect(await site).toBe('ran')
  })

  it('is told, as a payment is, that a request is being signed once the person confirmed it, and waits for it all the same', async () => {
    const { time, ledger } = world()
    ledger.hold('k', 5, Number.POSITIVE_INFINITY, { awaiting: () => ({ origin: SHOP, elsewhere: false, signing: true }) })
    const caught = await toldBy(ledger.exclusive('k', async () => 1)) as AddressHeldError
    expect(caught.reason).toBe(HELD_BY_SIGNING_WORDS)
    expect(caught.request).toEqual({ origin: SHOP, elsewhere: false, signing: true })
    const patient = ledger.exclusive('k', async () => 'ran', undefined, undefined, true)
    await later(5)
    time.advance(10 * HOLD_WAIT_MS)
    ledger.unhold('k', 5)
    expect(await patient).toBe('ran')
  })
})
