import { describe, expect, it } from 'vitest'
import { AddressHeldError, HELD_UNSENT_WORDS } from '../executor.js'
import type { LegError } from '../executor.js'
import { createPlaceLedger, GAP_AFTER_MS, HOLD_WAIT_MS, PROBE_EVERY_MS } from '../place-ledger.js'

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

describe('the nonce ledger', () => {
  it('runs the work of one key one at a time, in the order it was asked', async () => {
    const ledger = createPlaceLedger()
    const log: string[] = []
    const run = async (name: string, ms: number) => await ledger.exclusive('1:0xa', async (floor) => {
      log.push(`start ${name} ${String(floor)}`)
      await later(ms)
      ledger.take('1:0xa', floor)
      log.push(`end ${name}`)
      return floor
    })
    expect(await Promise.all([run('a', 20), run('b', 1), run('c', 1)])).toEqual([0, 1, 2])
    expect(log).toEqual(['start a 0', 'end a', 'start b 1', 'end b', 'start c 2', 'end c'])
  })

  it('lets two keys run side by side', async () => {
    const ledger = createPlaceLedger()
    let inside = 0
    let most = 0
    const run = async (key: string) => await ledger.exclusive(key, async () => { inside += 1; most = Math.max(most, inside); await later(5); inside -= 1 })
    await Promise.all([run('1:0xa'), run('1:0xb'), run('11155111:0xa')])
    expect(most).toBe(3)
  })

  it('does not hold a key behind work that threw, and does not take a nonce for it', async () => {
    const ledger = createPlaceLedger()
    await expect(ledger.exclusive('k', async () => { throw new Error('declined') })).rejects.toThrow('declined')
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(0)
  })

  it('keeps the highest nonce taken and forgets the oldest key when it is full', async () => {
    const ledger = createPlaceLedger()
    ledger.take('k', 9)
    ledger.take('k', 3)
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(10)
    for (let at = 0; at < 300; at += 1) ledger.take(`other-${String(at)}`, 1)
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(0)
  })

  it('gives a nonce back only while it is the last one taken', async () => {
    const ledger = createPlaceLedger()
    ledger.take('k', 5)
    ledger.take('k', 6)
    ledger.release('k', 5)
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(7)
    ledger.release('k', 6)
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(6)
  })

  describe('a payment signed and held unsent', () => {
    function held (until = 1_000 + 600_000) {
      const time = fakeTime()
      const ledger = createPlaceLedger(time.now, time.after)
      ledger.take('k', 5)
      ledger.hold('k', 5, until)
      return { time, ledger }
    }

    it('makes another payment from its key wait, and lets it begin once the hold is let go', async () => {
      const { ledger } = held()
      let began = false
      const run = ledger.exclusive('k', async (floor) => { began = true; return floor })
      expect(await ledger.exclusive('other', async (floor) => floor)).toBe(0)
      await later(5)
      expect(began).toBe(false)
      ledger.unhold('k', 5)
      expect(await run).toBe(6)
      expect(began).toBe(true)
    })

    it('lets a hold go with no help from the payment that waits: letting go, taking and giving back need no turn of the key', async () => {
      const { ledger } = held()
      const run = ledger.exclusive('k', async (floor) => floor)
      await later(5)
      ledger.take('k', 6)
      ledger.release('k', 6)
      ledger.hold('k', 5, 1_000 + 600_000)
      ledger.unhold('k', 5)
      expect(await run).toBe(6)
    })

    it('begins a waiting payment when the hold runs out, at the time it was given', async () => {
      const { time, ledger } = held(1_000 + 60_000)
      const run = ledger.exclusive('k', async (floor) => floor)
      await later(5)
      time.advance(59_999)
      await later(5)
      time.advance(1)
      expect(await run).toBe(6)
    })

    it('begins in turn: payments that waited for one hold go one after the other', async () => {
      const { ledger } = held()
      const log: string[] = []
      const run = async (name: string) => await ledger.exclusive('k', async (floor) => { log.push(name); ledger.take('k', floor); return floor })
      const all = Promise.all([run('a'), run('b')])
      await later(5)
      ledger.unhold('k', 5)
      expect(await all).toEqual([6, 7])
      expect(log).toEqual(['a', 'b'])
    })

    it('stops waiting after the longest it waits, with the error that tells why, and signs nothing', async () => {
      const { time, ledger } = held()
      let began = false
      const run = ledger.exclusive('k', async () => { began = true })
      const outcome = run.then(() => undefined, (caught: unknown) => caught)
      await later(5)
      time.advance(HOLD_WAIT_MS)
      const caught = await outcome
      expect(caught).toBeInstanceOf(AddressHeldError)
      expect(caught).toMatchObject({ kind: 'unavailable', reason: HELD_UNSENT_WORDS })
      expect(HELD_UNSENT_WORDS).toBe('an earlier payment from this address had not gone through yet')
      expect(began).toBe(false)
    })

    it('stops waiting when the payment is cancelled, and the key is not left stuck behind it', async () => {
      const { ledger } = held()
      const cancel = new AbortController()
      const run = ledger.exclusive('k', async () => 1, cancel.signal)
      const outcome = run.then(() => undefined, (caught: unknown) => caught)
      await later(5)
      cancel.abort()
      expect(await outcome).toMatchObject({ name: 'LegError', kind: 'unavailable' })
      ledger.unhold('k', 5)
      expect(await ledger.exclusive('k', async (floor) => floor)).toBe(6)
    })

    it('is not waited for by a payment cancelled before it began', async () => {
      const { ledger } = held()
      const cancel = new AbortController()
      cancel.abort()
      await expect(ledger.exclusive('k', async () => 1, cancel.signal)).rejects.toMatchObject({ kind: 'unavailable' })
    })
  })

  it('reads the hold against the clock it was given, so a hold on the executor\'s time is not seen as run out on another', async () => {
    // A clock far behind the machine's: a ledger that read the machine's would see this hold as run out at once.
    const ledger = createPlaceLedger(() => 1_000_000_000_000)
    ledger.hold('k', 5, 1_000_000_000_000 + 600_000)
    const cancel = new AbortController()
    const run = ledger.exclusive('k', async () => 'began', cancel.signal)
    const outcome = run.then(() => 'began', () => 'waited')
    await later(10)
    cancel.abort()
    expect(await outcome).toBe('waited')
  })

  describe('payments queued behind a hold', () => {
    function held () {
      const time = fakeTime()
      const ledger = createPlaceLedger(time.now, time.after)
      ledger.take('k', 5)
      ledger.hold('k', 5, 1_000 + 600_000)
      return { time, ledger }
    }

    it('all stop waiting by the longest one waits, counted from when each was asked and not from its turn', async () => {
      const { time, ledger } = held()
      const ran: string[] = []
      const ask = (name: string) => ledger.exclusive('k', async () => { ran.push(name) }).then(() => 'began', (caught: unknown) => caught instanceof AddressHeldError ? 'held' : 'other')
      const all = Promise.all([ask('a'), ask('b'), ask('c')])
      await later(5)
      time.advance(HOLD_WAIT_MS)
      expect(await all).toEqual(['held', 'held', 'held'])
      expect(ran).toEqual([])
    })

    it('leave the queue at once when their payment is cancelled, without waiting for their turn', async () => {
      const { ledger } = held()
      const first = ledger.exclusive('k', async () => 'first')
      const cancel = new AbortController()
      const second = ledger.exclusive('k', async () => 'second', cancel.signal)
      const outcome = second.then(() => 'began', (caught: unknown) => (caught as LegError).kind)
      await later(5)
      cancel.abort()
      expect(await outcome).toBe('unavailable')
      ledger.unhold('k', 5)
      expect(await first).toBe('first')
    })

    it('never let the next one begin beside work still in progress when one leaves early', async () => {
      const ledger = createPlaceLedger()
      let finish: () => void = () => {}
      const log: string[] = []
      const running = ledger.exclusive('k', async () => { log.push('a begins'); await new Promise<void>((resolve) => { finish = resolve }); log.push('a ends') })
      const cancel = new AbortController()
      const leaving = ledger.exclusive('k', async () => { log.push('b') }, cancel.signal)
      const outcome = leaving.then(() => 'began', () => 'left')
      const third = ledger.exclusive('k', async () => { log.push('c begins') })
      await later(5)
      cancel.abort()
      expect(await outcome).toBe('left')
      await later(5)
      expect(log).toEqual(['a begins'])
      finish()
      await running
      await third
      expect(log).toEqual(['a begins', 'a ends', 'c begins'])
    })
  })

  describe('a payment queued behind another payment\'s turn', () => {
    /** A turn of `k` that lasts until `finish` is called. */
    function turn () {
      const time = fakeTime()
      const ledger = createPlaceLedger(time.now, time.after)
      let finish: () => void = () => {}
      const running = ledger.exclusive('k', async () => { await new Promise<void>((resolve) => { finish = resolve }) })
      return { time, ledger, running, finish: () => { finish() } }
    }
    const outcomeOf = async (run: Promise<unknown>): Promise<string> => await run.then(() => 'began', (caught: unknown) => caught instanceof AddressHeldError ? 'held' : (caught as LegError).kind)

    it('tells that it waits while it is queued and that it does not at its turn', async () => {
      const { ledger, running, finish } = turn()
      await later(5)
      const events: string[] = []
      const queued = ledger.exclusive('k', async () => { events.push('turn') }, undefined, (waiting) => { events.push(waiting ? 'waits' : 'does not wait') })
      await later(5)
      expect(events).toEqual(['waits'])
      finish()
      await running
      await queued
      expect(events).toEqual(['waits', 'does not wait', 'turn'])
    })

    it('ends by the longest a payment waits, counted from its call, and leaves the turn it waited for undisturbed', async () => {
      const { time, ledger, running, finish } = turn()
      await later(5)
      const calls: boolean[] = []
      let began = false
      const queued = outcomeOf(ledger.exclusive('k', async () => { began = true }, undefined, (waiting) => { calls.push(waiting) }))
      await later(5)
      time.advance(HOLD_WAIT_MS - 1)
      await later(5)
      expect(calls).toEqual([true])
      time.advance(1)
      expect(await queued).toBe('held')
      expect(calls).toEqual([true, false])
      expect(began).toBe(false)
      finish()
      await running
      expect(await ledger.exclusive('k', async () => 'free')).toBe('free')
    })

    it('counts the time it was queued against the wait for a hold it then meets, with no stop in what it tells', async () => {
      const { time, ledger, running, finish } = turn()
      await later(5)
      const calls: boolean[] = []
      const queued = outcomeOf(ledger.exclusive('k', async () => 'began', undefined, (waiting) => { calls.push(waiting) }))
      await later(5)
      time.advance(HOLD_WAIT_MS - 30_000)
      ledger.take('k', 5)
      ledger.hold('k', 5, time.now() + 600_000)
      finish()
      await running
      await later(5)
      expect(calls).toEqual([true])
      time.advance(29_999)
      await later(5)
      expect(calls).toEqual([true])
      time.advance(1)
      expect(await queued).toBe('held')
      expect(calls).toEqual([true, false])
    })

    it('leaves at once, as a payment that is cancelled, with nothing told after', async () => {
      const { ledger, running, finish } = turn()
      await later(5)
      const cancel = new AbortController()
      const calls: boolean[] = []
      const queued = outcomeOf(ledger.exclusive('k', async () => 'began', cancel.signal, (waiting) => { calls.push(waiting) }))
      await later(5)
      cancel.abort()
      expect(await queued).toBe('unavailable')
      expect(calls).toEqual([true, false])
      finish()
      await running
    })
  })

  it('tells when it starts and stops waiting, whichever way the wait ends', async () => {
    const time = fakeTime()
    const ledger = createPlaceLedger(time.now, time.after)
    ledger.hold('k', 5, 1_000 + 600_000)
    const calls: boolean[] = []
    const run = ledger.exclusive('k', async () => 'began', undefined, (waiting) => { calls.push(waiting) })
    await later(5)
    expect(calls).toEqual([true])
    ledger.unhold('k', 5)
    expect(await run).toBe('began')
    expect(calls).toEqual([true, false])
    ledger.hold('k', 6, 1_000 + 600_000)
    const capped = ledger.exclusive('k', async () => 'began', undefined, (waiting) => { calls.push(waiting) }).catch(() => 'held')
    await later(5)
    time.advance(HOLD_WAIT_MS)
    expect(await capped).toBe('held')
    expect(calls).toEqual([true, false, true, false])
    expect(await ledger.exclusive('free', async () => 'free', undefined, (waiting) => { calls.push(waiting) })).toBe('free')
    expect(calls).toEqual([true, false, true, false])
  })

  describe('the clock', () => {
    it('tells its own time, so a hold is set in the time it reads', () => {
      const time = fakeTime(7_000)
      expect(createPlaceLedger(time.now, time.after).now()).toBe(7_000)
    })
  })

  describe('a hold that a payment that waits can see the end of', () => {
    function probed (answers: boolean[], throws = false) {
      const time = fakeTime()
      const ledger = createPlaceLedger(time.now, time.after)
      let asked = 0
      ledger.take('k', 5)
      ledger.hold('k', 5, time.now() + 3 * 86_400_000, {
        txid: '0xaa',
        settled: async () => {
          const at = asked
          asked += 1
          if (throws) throw new Error('the node did not answer')
          return answers[Math.min(at, answers.length - 1)] ?? false
        }
      })
      return { time, ledger, asked: () => asked }
    }

    it('lets the payment begin at once when the hold is already over for the chain, and the hold is gone', async () => {
      const { ledger } = probed([true])
      expect(await ledger.exclusive('k', async (floor) => floor)).toBe(6)
      expect(ledger.heldAt('k', 5)).toBe(false)
      expect(ledger.holdOn('0xaa')).toBeUndefined()
    })

    it('asks again every so often while the payment waits, and begins the payment the moment the chain shows the hold over', async () => {
      const { time, ledger, asked } = probed([false, false, true])
      const run = ledger.exclusive('k', async (floor) => floor)
      await later(5)
      expect(asked()).toBe(1)
      time.advance(PROBE_EVERY_MS)
      await later(5)
      expect(asked()).toBe(2)
      time.advance(PROBE_EVERY_MS)
      expect(await run).toBe(6)
    })

    it('does not ask when nothing waits', async () => {
      const { time, ledger, asked } = probed([true])
      time.advance(10 * PROBE_EVERY_MS)
      await later(5)
      expect(asked()).toBe(0)
      expect(ledger.heldAt('k', 5)).toBe(true)
    })

    it('keeps the hold when the chain cannot be asked, and the payment ends by the longest it waits', async () => {
      const { time, ledger } = probed([true], true)
      const run = ledger.exclusive('k', async () => 'began').then(() => 'began', (caught: unknown) => caught)
      await later(5)
      for (let at = 0; at < HOLD_WAIT_MS / PROBE_EVERY_MS; at += 1) { time.advance(PROBE_EVERY_MS); await later(2) }
      expect(await run).toBeInstanceOf(AddressHeldError)
      expect(ledger.heldAt('k', 5)).toBe(true)
    })

    it('names the transaction that holds the address to the payment that waits, and names it in the error when the wait ends', async () => {
      const { time, ledger } = probed([false])
      const told: Array<string | undefined> = []
      const run = ledger.exclusive('k', async () => 'began', undefined, (waiting, holder) => { if (waiting) told.push(holder) }).then(() => 'began', (caught: unknown) => caught)
      await later(5)
      expect(told).toEqual(['0xaa'])
      for (let at = 0; at < HOLD_WAIT_MS / PROBE_EVERY_MS; at += 1) { time.advance(PROBE_EVERY_MS); await later(2) }
      expect(await run).toMatchObject({ holder: '0xaa' })
    })
  })

  describe('a hold the person gives up on', () => {
    it('is let go by the id of its transaction, and the nonce goes back when it was the last one taken', async () => {
      const ledger = createPlaceLedger()
      ledger.take('k', 5)
      ledger.hold('k', 5, ledger.now() + 600_000, { txid: '0xaa' })
      expect(ledger.holdOn('0xaa')).toEqual({})
      ledger.letGo('0xaa')
      expect(ledger.heldAt('k', 5)).toBe(false)
      expect(await ledger.exclusive('k', async (floor) => floor)).toBe(5)
    })

    it('leaves a nonce that a later one is taken behind where it is', async () => {
      const ledger = createPlaceLedger()
      ledger.take('k', 5)
      ledger.take('k', 6)
      ledger.hold('k', 5, ledger.now() + 600_000, { txid: '0xaa' })
      ledger.letGo('0xaa')
      expect(await ledger.exclusive('k', async (floor) => floor)).toBe(7)
    })

    it('does nothing for a transaction it holds nothing for', () => {
      const ledger = createPlaceLedger()
      expect(() => { ledger.letGo('0xbb') }).not.toThrow()
    })
  })

  describe('a leg that waits behind a nonce no transaction is known at', () => {
    function stuck () {
      const time = fakeTime()
      const ledger = createPlaceLedger(time.now, time.after)
      ledger.take('k', 7)
      ledger.hold('k', 7, time.now() + 86_400_000, { txid: '0xbb' })
      return { time, ledger }
    }

    it('is said to be stuck only after it has waited behind the same missing nonce for a long time', () => {
      const { time, ledger } = stuck()
      ledger.behind('k', 7, 5)
      expect(ledger.holdOn('0xbb')).toEqual({})
      time.advance(GAP_AFTER_MS - 1)
      expect(ledger.holdOn('0xbb')).toEqual({})
      time.advance(1)
      expect(ledger.holdOn('0xbb')).toEqual({ missing: 5 })
    })

    it('starts counting again when the missing nonce is another, and stops when the leg is no longer behind a gap', () => {
      const { time, ledger } = stuck()
      ledger.behind('k', 7, 5)
      time.advance(GAP_AFTER_MS)
      ledger.behind('k', 7, 6)
      expect(ledger.holdOn('0xbb')).toEqual({})
      time.advance(GAP_AFTER_MS)
      expect(ledger.holdOn('0xbb')).toEqual({ missing: 6 })
      ledger.behind('k', 7, undefined)
      expect(ledger.holdOn('0xbb')).toEqual({})
    })

    it('keeps what it knows of the gap through the renewal of its hold at every step', () => {
      const { time, ledger } = stuck()
      ledger.behind('k', 7, 5)
      time.advance(GAP_AFTER_MS)
      ledger.hold('k', 7, time.now() + 86_400_000, { txid: '0xbb' })
      expect(ledger.holdOn('0xbb')).toEqual({ missing: 5 })
    })

    it('is let go by the person with the floor put back to the missing nonce, so the next payment takes it and the leg can go on behind it', async () => {
      const { time, ledger } = stuck()
      ledger.behind('k', 7, 5)
      time.advance(GAP_AFTER_MS)
      ledger.letGo('0xbb')
      expect(ledger.holdOn('0xbb')).toEqual({ letGo: 5 })
      expect(await ledger.exclusive('k', async (floor) => floor)).toBe(5)
    })

    it('does not put the floor back under a nonce that another leg still holds', async () => {
      const { time, ledger } = stuck()
      ledger.take('k', 9)
      ledger.hold('k', 9, time.now() + 86_400_000, { txid: '0xcc' })
      ledger.behind('k', 7, 5)
      time.advance(GAP_AFTER_MS)
      ledger.letGo('0xbb')
      ledger.unhold('k', 9)
      expect(await ledger.exclusive('k', async (floor) => floor)).toBe(10)
    })

    it('knows whether a nonce is held, for the leg to tell a gap from an earlier payment that is still going', () => {
      const { ledger } = stuck()
      expect(ledger.heldAt('k', 7)).toBe(true)
      expect(ledger.heldAt('k', 6)).toBe(false)
      expect(ledger.heldAt('other', 7)).toBe(false)
    })
  })
})

describe('the floor read without waiting', () => {
  it('is the lowest nonce the payments left free, whatever holds or runs are in the way', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    expect(ledger.floorOf('k')).toBe(0)
    ledger.take('k', 6)
    ledger.hold('k', 7, time.now() + 90_000)
    const run = ledger.exclusive('k', async (floor) => floor)
    expect(ledger.floorOf('k')).toBe(7)
    expect(ledger.floorOf('other')).toBe(0)
    time.advance(90_000)
    expect(await run).toBe(7)
  })
})

describe('what a signer that does not queue may read of a key', () => {
  it('lists the holds of a key, lowest nonce first, with the probe each carries, and not the ones that ran out', () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    const probe = async (): Promise<boolean> => false
    expect(ledger.holdsOf('k')).toEqual([])
    ledger.hold('k', 9, time.now() + 90_000, { settled: probe })
    ledger.hold('k', 7, time.now() + 1_000)
    ledger.hold('other', 3, time.now() + 90_000)
    expect(ledger.holdsOf('k')).toEqual([{ place: 7 }, { place: 9, settled: probe }])
    time.advance(1_000)
    expect(ledger.holdsOf('k')).toEqual([{ place: 9, settled: probe }])
    ledger.unhold('k', 9)
    expect(ledger.holdsOf('k')).toEqual([])
    ledger.hold('k', 9, time.now() + 90_000)
    expect(ledger.holdsOf('k')).toEqual([{ place: 9 }])
  })

  it('does not hand what a hold that ran out carried to the hold set at its nonce afterwards, though nothing looked at the key in between', () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    const probe = async (): Promise<boolean> => false
    ledger.hold('k', 7, time.now() + 1_000, { settled: probe, txid: '0xold' })
    time.advance(1_001)
    ledger.hold('k', 7, time.now() + 90_000)
    expect(ledger.holdsOf('k')).toEqual([{ place: 7 }])
    expect(ledger.holdOn('0xold')).toBeUndefined()
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xnew' })
    ledger.hold('k', 7, time.now() + 90_000)
    expect(ledger.holdOn('0xnew')).toBeDefined()
  })

  it('gives a hold made again for a nonce the probe it is given and none otherwise, and keeps its transaction and its gap through a renewal', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    const probe = async (): Promise<boolean> => false
    ledger.hold('k', 7, time.now() + 90_000, { settled: probe, txid: '0xsite' })
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xpayment' })
    expect(ledger.holdsOf('k')).toEqual([{ place: 7 }])
    expect(ledger.holdOn('0xpayment')).toBeDefined()
    expect(ledger.holdOn('0xsite')).toBeUndefined()
    ledger.hold('k', 7, time.now() + 90_000, { settled: probe })
    expect(ledger.holdsOf('k')).toEqual([{ place: 7, settled: probe }])
    expect(ledger.holdOn('0xpayment')).toBeDefined()
    ledger.hold('k', 7, time.now() + 90_000)
    expect(ledger.holdsOf('k')).toEqual([{ place: 7 }])
  })

  it('tracks a passive hold without making a run wait for it, names a hold a run waits for before it, and counts its nonce as spoken for', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xsent', passive: true })
    expect(ledger.heldAt('k', 7)).toBe(true)
    expect(ledger.holdOn('0xsent')).toEqual({ passive: true })
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(0)
    ledger.take('k', 6)
    expect(ledger.floorOf('k')).toBe(8)
    ledger.hold('k', 11, time.now() + 90_000, { txid: '0xwaited' })
    const holders: Array<string | undefined> = []
    const waiting = ledger.exclusive('k', async (floor) => floor, undefined, (on, holder) => { if (on) holders.push(holder) })
    await later(5)
    expect(holders.filter((holder) => holder !== undefined)).toEqual(['0xwaited'])
    ledger.unhold('k', 11)
    expect(await waiting).toBe(8)
  })

  it('lets a run that waits for a hold go on when that hold becomes passive, and waits again for it when it is made again without', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xsent' })
    let began = false
    const waiting = ledger.exclusive('k', async (floor) => { began = true; return floor })
    await later(5)
    expect(began).toBe(false)
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xsent', passive: true })
    await waiting
    expect(began).toBe(true)
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xsent' })
    let again = false
    void ledger.exclusive('k', async () => { again = true })
    await later(5)
    expect(again).toBe(false)
  })

  it('ends a passive hold when its probe says a block has it, as the next run that begins asks', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    let mined = false
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xsent', passive: true, settled: async () => mined })
    await ledger.exclusive('k', async () => 0)
    expect(ledger.heldAt('k', 7)).toBe(true)
    mined = true
    await ledger.exclusive('k', async () => 0)
    expect(ledger.heldAt('k', 7)).toBe(false)
  })

  it('asks the probe of the passive hold at one nonce alone, lets it go when the chain shows it over, and leaves every other hold as it is', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    const asked: number[] = []
    let over = false
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xsent', passive: true, settled: async () => { asked.push(7); return over } })
    ledger.hold('k', 8, time.now() + 90_000, { txid: '0xwaited', settled: async () => { asked.push(8); return true } })
    ledger.hold('k', 9, time.now() + 90_000, { txid: '0xnoprobe', passive: true })
    await ledger.askPassive('k', 7)
    expect(ledger.heldAt('k', 7)).toBe(true)
    over = true
    await ledger.askPassive('k', 8)
    await ledger.askPassive('k', 9)
    await ledger.askPassive('other', 7)
    expect(asked).toEqual([7])
    time.advance(PROBE_EVERY_MS)
    await ledger.askPassive('k', 7)
    expect(ledger.heldAt('k', 7)).toBe(false)
    expect([ledger.heldAt('k', 8), ledger.heldAt('k', 9)]).toEqual([true, true])
    expect(asked).toEqual([7, 7])
  })

  it('asks the probe of a passive hold once in the time a payment that waits would, however often the legs behind its nonce step', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    let asked = 0
    ledger.hold('k', 7, time.now() + 3_600_000, { txid: '0xsent', passive: true, settled: async () => { asked += 1; return false } })
    for (let step = 0; step < 5; step += 1) await ledger.askPassive('k', 7)
    expect(asked).toBe(1)
    time.advance(PROBE_EVERY_MS - 1)
    await ledger.askPassive('k', 7)
    expect(asked).toBe(1)
    time.advance(1)
    await ledger.askPassive('k', 7)
    expect(asked).toBe(2)
  })

  it('keeps a passive hold whose probe fails when it is asked at its nonce', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    ledger.hold('k', 7, time.now() + 90_000, { txid: '0xsent', passive: true, settled: async () => { throw new Error('down') } })
    await ledger.askPassive('k', 7)
    expect(ledger.heldAt('k', 7)).toBe(true)
  })

  it('says a key is working from the moment its work is let past the queue and the holds until the work ends, and not while it only waits', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    ledger.hold('k', 7, time.now() + 90_000)
    let finish: () => void = () => {}
    const gate = new Promise<void>((resolve) => { finish = resolve })
    const run = ledger.exclusive('k', async (floor) => { await gate; return floor })
    const behind = ledger.exclusive('k', async (floor) => floor)
    await later(5)
    expect(ledger.working('k')).toBe(false)
    ledger.unhold('k', 7)
    await later(5)
    expect(ledger.working('k')).toBe(true)
    expect(ledger.working('other')).toBe(false)
    finish()
    await run
    await behind
    expect(ledger.working('k')).toBe(false)
  })

  it('says a key is no longer working when its work threw, and when a run behind it gave up while it worked', async () => {
    const time = fakeTime(5)
    const ledger = createPlaceLedger(time.now, time.after)
    await expect(ledger.exclusive('k', async () => { throw new Error('declined') })).rejects.toThrow('declined')
    expect(ledger.working('k')).toBe(false)
    let finish: () => void = () => {}
    const gate = new Promise<void>((resolve) => { finish = resolve })
    const run = ledger.exclusive('k', async () => { await gate })
    await later(5)
    const gone = new AbortController()
    const behind = ledger.exclusive('k', async () => 0, gone.signal)
    gone.abort()
    await expect(behind).rejects.toThrow()
    expect(ledger.working('k')).toBe(true)
    finish()
    await run
    expect(ledger.working('k')).toBe(false)
  })
})
