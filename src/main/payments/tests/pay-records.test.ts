import { describe, expect, it, vi } from 'vitest'
import type { PaymentReceipt } from '../../../contracts/index.js'
import { MAX_POLLS_PER_ORIGIN, MAX_RECORDS_PER_ORIGIN, createPayRecords, isTerminal } from '../pay-records.js'

const SITE = 'https://shop.example'
const RECEIPT: PaymentReceipt = { accepted: 0, txid: '0xabc' }

function records () {
  let n = 0
  return createPayRecords(() => `pay_${++n}`)
}

describe('pay records', () => {
  it('opens a record asking, readable by its origin and by no other', () => {
    const r = records()
    const record = r.open(SITE)
    expect(record).toMatchObject({ id: 'pay_1', origin: SITE, status: 'asking' })
    expect(r.read(SITE, 'pay_1')).toBe(record)
    expect(r.read('https://other.example', 'pay_1')).toBeUndefined()
    expect(r.read(SITE, 'pay_2')).toBeUndefined()
  })

  it('moves on and keeps the first ending: paid, denied and failed are final', () => {
    const r = records()
    const record = r.open(SITE)
    r.move(record, 'paying')
    expect(record.status).toBe('paying')
    r.move(record, 'paid', RECEIPT)
    r.move(record, 'failed')
    r.move(record, 'denied')
    expect(record).toMatchObject({ status: 'paid', receipt: RECEIPT })
    expect(['asking', 'paying'].map((status) => isTerminal(status as 'asking'))).toEqual([false, false])
    expect(['paid', 'denied', 'failed'].map((status) => isTerminal(status as 'paid'))).toEqual([true, true, true])
  })

  it('keeps the most a site may hold, refusing with limit while none has ended and dropping the oldest ended one when one has', () => {
    const r = records()
    const open = Array.from({ length: MAX_RECORDS_PER_ORIGIN }, () => r.open(SITE))
    expect(() => r.open(SITE)).toThrowError(expect.objectContaining({ code: 'limit' }))
    r.move(open[3]!, 'denied')
    r.move(open[1]!, 'failed')
    const next = r.open(SITE)
    expect(next.status).toBe('asking')
    expect(r.read(SITE, open[1]!.id)).toBeUndefined()
    expect(r.read(SITE, open[3]!.id)).toBe(open[3])
    expect(r.read(SITE, open[0]!.id)).toBe(open[0])
  })

  it('counts each origin on its own', () => {
    const r = records()
    for (let i = 0; i < MAX_RECORDS_PER_ORIGIN; i++) r.open(SITE)
    expect(r.open('https://other.example').status).toBe('asking')
  })
})

describe('waiting for a change', () => {
  it('returns at once when the status is no longer the one the page read, or the call is already over', async () => {
    const r = records()
    const record = r.open(SITE)
    await r.changed(record, 'paying', 1_000, new AbortController().signal)
    const over = new AbortController()
    over.abort()
    await r.changed(record, 'asking', 1_000, over.signal)
  })

  it('wakes when the record moves', async () => {
    const r = records()
    const record = r.open(SITE)
    let woke = false
    const waiting = r.changed(record, 'asking', 60_000, new AbortController().signal).then(() => { woke = true })
    await Promise.resolve()
    expect(woke).toBe(false)
    r.move(record, 'paying')
    await waiting
    expect(woke).toBe(true)
    expect(record.listeners.size).toBe(0)
  })

  it('ends at its time, and when the call is abandoned, and leaves nothing behind', async () => {
    vi.useFakeTimers()
    try {
      const r = records()
      const record = r.open(SITE)
      const timed = r.changed(record, 'asking', 25_000, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(25_000)
      await timed
      const gone = new AbortController()
      const abandoned = r.changed(record, 'asking', 25_000, gone.signal)
      gone.abort()
      await abandoned
      expect(record.listeners.size).toBe(0)
      // The slots were given back: the most polls fit again.
      const stop = new AbortController()
      const again = Array.from({ length: MAX_POLLS_PER_ORIGIN }, () => r.changed(record, 'asking', 25_000, stop.signal))
      stop.abort()
      await Promise.all(again)
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses the poll past the most an origin may have waiting, and counts each origin on its own', async () => {
    const r = records()
    const record = r.open(SITE)
    const other = r.open('https://other.example')
    const stop = new AbortController()
    const waiting = Array.from({ length: MAX_POLLS_PER_ORIGIN }, () => r.changed(record, 'asking', 60_000, stop.signal))
    await expect(r.changed(record, 'asking', 60_000, stop.signal)).rejects.toMatchObject({ code: 'limit' })
    const elsewhere = r.changed(other, 'asking', 60_000, stop.signal)
    stop.abort()
    await Promise.all([...waiting, elsewhere])
  })
})

describe('waiting on the record alone', () => {
  it('takes no part of the origin\'s polls: more waits than the most polls fit, each woken when the record moves', async () => {
    const r = records()
    const record = r.open(SITE)
    const stop = new AbortController()
    const polling = Array.from({ length: MAX_POLLS_PER_ORIGIN }, () => r.changed(record, 'asking', 60_000, stop.signal))
    const waiting = Array.from({ length: MAX_POLLS_PER_ORIGIN + 4 }, () => r.wait(record, 'asking', new AbortController().signal))
    // The origin's polls are all taken, and a wait is not one of them.
    await expect(r.changed(record, 'asking', 60_000, stop.signal)).rejects.toMatchObject({ code: 'limit' })
    r.move(record, 'paying')
    await Promise.all(waiting)
    stop.abort()
    await Promise.all(polling)
    expect(record.listeners.size).toBe(0)
  })

  it('returns at once when `since` is absent or is not the status, or the call is already over, and ends when its signal aborts', async () => {
    const r = records()
    const record = r.open(SITE)
    await r.wait(record, undefined, new AbortController().signal)
    await r.wait(record, 'paying', new AbortController().signal)
    const over = new AbortController()
    over.abort()
    await r.wait(record, 'asking', over.signal)
    const gone = new AbortController()
    const waiting = r.wait(record, 'asking', gone.signal)
    expect(record.listeners.size).toBe(1)
    gone.abort()
    await waiting
    expect(record.listeners.size).toBe(0)
  })
})
