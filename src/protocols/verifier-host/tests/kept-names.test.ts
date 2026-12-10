// The bounds on the IPNS names the host keeps findable for pages: how many for one principal and in all, how often one is put again, when one is dropped, and what the host
// remembers of a record between the read that proved it and the keeper that asks for it. Pure: the clock is handed in.

import { describe, expect, it } from 'vitest'
import type { VerifiedIpnsRecord } from '../../ipfs/ipns.js'
import { KEPT_LIMITS, KEPT_PUT_EVERY_SECONDS, KeptNames, MAX_KEPT_NAMES, MAX_KEPT_PER_PRINCIPAL, RecentRecords } from '../kept-names.js'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const NAME = (n: number): string => `k51name${String(n)}`
const APP = 'code:app.example'
const OTHER = 'code:other.example'

function clock (start = 1_000_000): { now: () => number, advance: (ms: number) => void } {
  let at = start
  return { now: () => at, advance: (ms) => { at += ms } }
}

const recordOf = (key: string, sequence: bigint, validUntil: number): VerifiedIpnsRecord => ({ key, sequence, value: '/ipfs/bafy', bytes: new Uint8Array([1, 2, 3]), validUntil })

describe('the values the bounds have', () => {
  it('keep eight names for one principal and twenty-four in all, so eight of the node\'s thirty-two stay free, and put each again every twelve hours', () => {
    expect(MAX_KEPT_PER_PRINCIPAL).toBe(8)
    expect(MAX_KEPT_NAMES).toBe(24)
    expect(KEPT_PUT_EVERY_SECONDS).toBe(12 * 60 * 60)
    expect(KEPT_LIMITS).toEqual({ perPrincipal: 8, total: 24, putEveryMs: 12 * HOUR })
  })
})

describe('what the host remembers of a record a read proved', () => {
  it('hands back the record of exactly the sequence asked for, while it has not ended', () => {
    const time = clock()
    const recent = new RecentRecords(time.now)
    recent.add(recordOf('a', 3n, time.now() + HOUR))
    expect(recent.take('a', 3n)?.sequence).toBe(3n)
    expect(recent.take('a', 2n)).toBeUndefined()
    expect(recent.take('b', 3n)).toBeUndefined()
    time.advance(2 * HOUR)
    expect(recent.take('a', 3n)).toBeUndefined()
  })

  it('keeps the newest sequence of a key, whichever order the reads proved them in', () => {
    const time = clock()
    const recent = new RecentRecords(time.now)
    recent.add(recordOf('a', 5n, time.now() + HOUR))
    recent.add(recordOf('a', 4n, time.now() + HOUR))
    expect(recent.take('a', 5n)).toBeDefined()
    expect(recent.take('a', 4n)).toBeUndefined()
    recent.add(recordOf('a', 6n, time.now() + HOUR))
    expect(recent.take('a', 6n)).toBeDefined()
  })

  it('forgets the oldest key past thirty-two, so a host that reads many names holds a bounded amount', () => {
    const time = clock()
    const recent = new RecentRecords(time.now)
    for (let n = 0; n < 33; n += 1) recent.add(recordOf(NAME(n), 1n, time.now() + HOUR))
    expect(recent.take(NAME(0), 1n)).toBeUndefined()
    expect(recent.take(NAME(1), 1n)).toBeDefined()
    expect(recent.take(NAME(32), 1n)).toBeDefined()
  })
})

describe('the names kept for the pages that read them', () => {
  function books (limits = KEPT_LIMITS): { kept: KeptNames, time: ReturnType<typeof clock> } {
    const time = clock()
    return { kept: new KeptNames(limits, time.now), time }
  }

  it('puts a name read the first time, and not again until twelve hours after the node took it', () => {
    const { kept, time } = books()
    const until = time.now() + 5 * DAY
    expect(kept.admit(APP, NAME(1), 1n, until)).toEqual({ put: true, release: [] })
    kept.taken(NAME(1), 1n)
    time.advance(11 * HOUR)
    expect(kept.admit(APP, NAME(1), 1n, until).put).toBe(false)
    time.advance(HOUR)
    expect(kept.admit(APP, NAME(1), 1n, until).put).toBe(true)
  })

  it('puts a newer record at once, and never an older one than the one kept', () => {
    const { kept, time } = books()
    const until = time.now() + 5 * DAY
    kept.admit(APP, NAME(1), 4n, until)
    kept.taken(NAME(1), 4n)
    expect(kept.admit(APP, NAME(1), 5n, until).put).toBe(true)
    kept.taken(NAME(1), 5n)
    expect(kept.admit(APP, NAME(1), 4n, until).put).toBe(false)
  })

  it('never keeps a record that has ended, and drops one that ends while it is kept, with nothing to put again', () => {
    const { kept, time } = books()
    expect(kept.admit(APP, NAME(1), 1n, time.now())).toEqual({ put: false, release: [], refused: 'ended' })
    expect(kept.admit(APP, NAME(1), 1n, time.now() - 1)).toMatchObject({ refused: 'ended' })
    expect(kept.count()).toBe(0)
    kept.admit(APP, NAME(2), 1n, time.now() + 2 * HOUR)
    kept.taken(NAME(2), 1n)
    expect(kept.count()).toBe(1)
    time.advance(3 * HOUR)
    expect(kept.count()).toBe(0)
    expect(kept.admit(APP, NAME(2), 1n, time.now() - HOUR).put).toBe(false)
  })

  it('keeps eight names for one principal, and lets go of the one read longest ago to take a ninth', () => {
    const { kept, time } = books()
    const until = time.now() + 5 * DAY
    for (let n = 1; n <= 8; n += 1) expect(kept.admit(APP, NAME(n), 1n, until)).toEqual({ put: true, release: [] })
    // Reading the first again makes it the newest, so the second is the one that gives way.
    kept.admit(APP, NAME(1), 1n, until)
    expect(kept.admit(APP, NAME(9), 1n, until)).toEqual({ put: true, release: [NAME(2)] })
    expect(kept.count()).toBe(8)
  })

  it('counts a name two principals read as one name and one place in all, and lets it go only when both have', () => {
    const { kept, time } = books()
    const until = time.now() + 5 * DAY
    kept.admit(APP, NAME(1), 1n, until)
    kept.admit(OTHER, NAME(1), 1n, until)
    expect(kept.count()).toBe(1)
    expect(kept.forgetPrincipal(APP)).toEqual([])
    expect(kept.count()).toBe(1)
    expect(kept.forgetPrincipal(OTHER)).toEqual([NAME(1)])
    expect(kept.count()).toBe(0)
  })

  it('keeps twenty-four names in all, and refuses the twenty-fifth without dropping anyone else\'s', () => {
    const { kept, time } = books()
    const until = time.now() + 5 * DAY
    for (let n = 0; n < 24; n += 1) expect(kept.admit(`code:site${String(Math.floor(n / 8))}.example`, NAME(n), 1n, until).put).toBe(true)
    expect(kept.admit('code:another.example', NAME(100), 1n, until)).toEqual({ put: false, release: [], refused: 'full' })
    expect(kept.count()).toBe(24)
    // A name already kept is still read: it takes no place.
    expect(kept.admit('code:another.example', NAME(0), 1n, until).refused).toBeUndefined()
  })

  it('drops a name the node never took, so it holds no place, and keeps one it took before, to try again', () => {
    const { kept, time } = books()
    const until = time.now() + 5 * DAY
    kept.admit(APP, NAME(1), 1n, until)
    kept.failed(NAME(1))
    expect(kept.count()).toBe(0)
    kept.admit(APP, NAME(2), 1n, until)
    kept.taken(NAME(2), 1n)
    time.advance(13 * HOUR)
    expect(kept.admit(APP, NAME(2), 1n, until).put).toBe(true)
    kept.failed(NAME(2))
    expect(kept.count()).toBe(1)
    expect(kept.admit(APP, NAME(2), 1n, until).put).toBe(true)
  })

  it('lets go of every name at once, as the switch turned off does, and answers them for the node to drop', () => {
    const { kept, time } = books()
    const until = time.now() + 5 * DAY
    kept.admit(APP, NAME(1), 1n, until)
    kept.admit(OTHER, NAME(2), 1n, until)
    expect(kept.clear().sort()).toEqual([NAME(1), NAME(2)])
    expect(kept.count()).toBe(0)
  })
})
