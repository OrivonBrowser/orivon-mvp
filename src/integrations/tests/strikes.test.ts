import { describe, expect, it } from 'vitest'
import { RETRY_AFTER_MS, STRIKE_LIMIT, STRIKE_WINDOW_MS, createStrikes, failingWords } from '../strikes.js'

function ledger (start = 1_000_000) {
  let time = start
  const strikes = createStrikes({ now: () => time })
  return { strikes, at: (ms: number) => { time = start + ms }, advance: (ms: number) => { time += ms } }
}

describe('strikes', () => {
  it('is not failing before the third strike, and failing on it', () => {
    const { strikes, advance } = ledger()
    expect(strikes.record('a', 'deadline')).toBeUndefined()
    advance(1_000)
    expect(strikes.record('a', 'deadline')).toBeUndefined()
    expect(strikes.failing('a')).toBeUndefined()
    advance(1_000)
    const failing = strikes.record('a', 'deadline')
    expect(STRIKE_LIMIT).toBe(3)
    expect(failing).toMatchObject({ strikes: 3, kind: 'deadline' })
    expect(strikes.failing('a')).toEqual(failing)
  })

  it('counts three in ten minutes and no more: a strike older than the window is forgotten', () => {
    const { strikes, advance } = ledger()
    strikes.record('a', 'deadline')
    advance(STRIKE_WINDOW_MS - 1_000)
    strikes.record('a', 'deadline')
    advance(2_000)
    // The first is now older than the window, so this is the second inside it.
    expect(strikes.record('a', 'deadline')).toBeUndefined()
    expect(strikes.failing('a')).toBeUndefined()
  })

  it('keeps the moment it began to fail while it goes on, and counts the strikes inside the window', () => {
    const { strikes, advance } = ledger()
    const began = 1_000_000 + 2_000
    strikes.record('a', 'malformed')
    advance(1_000)
    strikes.record('a', 'malformed')
    advance(1_000)
    strikes.record('a', 'malformed')
    advance(10_000)
    const again = strikes.record('a', 'malformed')
    expect(again).toMatchObject({ since: began, strikes: 4 })
  })

  it('recovers on a clean call: the strikes go and the integration is no longer failing', () => {
    const { strikes } = ledger()
    for (let count = 0; count < 3; count++) strikes.record('a', 'deadline')
    expect(strikes.failing('a')).toBeDefined()
    expect(strikes.clean('a')).toBe(true)
    expect(strikes.failing('a')).toBeUndefined()
    // It starts from nothing: two more strikes are not enough.
    strikes.record('a', 'deadline')
    strikes.record('a', 'deadline')
    expect(strikes.failing('a')).toBeUndefined()
  })

  it('says a clean call changed nothing when the integration was not failing', () => {
    const { strikes } = ledger()
    strikes.record('a', 'deadline')
    expect(strikes.clean('a')).toBe(false)
    expect(strikes.clean('unknown')).toBe(false)
  })

  it('keeps each integration apart', () => {
    const { strikes } = ledger()
    for (let count = 0; count < 3; count++) strikes.record('a', 'deadline')
    strikes.record('b', 'deadline')
    expect(strikes.failing('a')).toBeDefined()
    expect(strikes.failing('b')).toBeUndefined()
  })

  it('stops failing once nothing has gone wrong for the whole window', () => {
    const { strikes, advance } = ledger()
    for (let count = 0; count < 3; count++) strikes.record('a', 'crash')
    advance(STRIKE_WINDOW_MS + 1)
    expect(strikes.failing('a')).toBeUndefined()
  })

  describe('skipping', () => {
    it('skips a failing integration until it may be tried again, then lets a call through', () => {
      const { strikes, advance } = ledger()
      for (let count = 0; count < 3; count++) strikes.record('a', 'deadline')
      expect(strikes.skipped('a')).toBe(true)
      advance(RETRY_AFTER_MS - 1)
      expect(strikes.skipped('a')).toBe(true)
      advance(2)
      expect(strikes.skipped('a')).toBe(false)
      // It is still failing, and shown so, until a call comes back clean.
      expect(strikes.failing('a')).toBeDefined()
    })

    it('skips it again for a while after a trial that failed', () => {
      const { strikes, advance } = ledger()
      for (let count = 0; count < 3; count++) strikes.record('a', 'deadline')
      advance(RETRY_AFTER_MS + 1)
      expect(strikes.skipped('a')).toBe(false)
      strikes.record('a', 'deadline')
      expect(strikes.skipped('a')).toBe(true)
    })

    it('skips an integration that is not failing never', () => {
      const { strikes } = ledger()
      strikes.record('a', 'deadline')
      expect(strikes.skipped('a')).toBe(false)
      expect(strikes.skipped('unknown')).toBe(false)
    })
  })

  describe('one trial after the minute', () => {
    const failed = (strikes: ReturnType<typeof ledger>['strikes']): void => { for (let count = 0; count < 3; count++) strikes.record('a', 'deadline') }

    it('lets exactly one call through after the minute, and skips the rest while it is out', () => {
      const { strikes, advance } = ledger()
      failed(strikes)
      expect(strikes.asked('a')).toBe(false)
      advance(RETRY_AFTER_MS + 1)
      expect(strikes.skipped('a')).toBe(false)
      expect(strikes.asked('a')).toBe(true)
      expect(strikes.skipped('a')).toBe(true)
      expect(strikes.asked('a')).toBe(false)
    })

    it('lets the next trial through a minute after the last one, and none sooner', () => {
      const { strikes, advance } = ledger()
      failed(strikes)
      advance(RETRY_AFTER_MS + 1)
      strikes.asked('a')
      advance(RETRY_AFTER_MS - 1_000)
      expect(strikes.skipped('a')).toBe(true)
      advance(2_000)
      expect(strikes.skipped('a')).toBe(false)
    })

    it('clears the trial on a clean answer and on a strike', () => {
      const { strikes, advance } = ledger()
      failed(strikes)
      advance(RETRY_AFTER_MS + 1)
      strikes.asked('a')
      strikes.clean('a')
      expect(strikes.asked('a')).toBe(true)
      failed(strikes)
      advance(RETRY_AFTER_MS + 1)
      strikes.asked('a')
      strikes.record('a', 'deadline')
      expect(strikes.skipped('a')).toBe(true)
      advance(RETRY_AFTER_MS + 1)
      expect(strikes.asked('a')).toBe(true)
    })

    it('asks an integration that is not failing always', () => {
      const { strikes } = ledger()
      expect(strikes.asked('a')).toBe(true)
      strikes.record('a', 'deadline')
      expect(strikes.asked('a')).toBe(true)
    })
  })

  describe('calls in flight together', () => {
    it('counts three deadlines missed by calls made at the same moment as one strike', () => {
      const { strikes, advance } = ledger()
      const askedAt = 1_000_000
      advance(5_000)
      strikes.record('a', 'deadline', askedAt)
      strikes.record('a', 'deadline', askedAt)
      strikes.record('a', 'deadline', askedAt + 100)
      expect(strikes.failing('a')).toBeUndefined()
    })

    it('counts a call made after the last strike', () => {
      const { strikes, advance } = ledger()
      advance(5_000)
      strikes.record('a', 'deadline', 1_000_000)
      advance(5_000)
      strikes.record('a', 'deadline', 1_005_001)
      advance(5_000)
      strikes.record('a', 'deadline', 1_010_001)
      expect(strikes.failing('a')).toMatchObject({ strikes: 3 })
    })

    it('still counts other kinds of strike made at the same moment', () => {
      const { strikes } = ledger()
      strikes.record('a', 'crash')
      strikes.record('a', 'malformed')
      strikes.record('a', 'crash')
      expect(strikes.failing('a')).toBeDefined()
    })
  })

  it('says when the failing state lapses if nothing more goes wrong', () => {
    const { strikes, advance } = ledger()
    expect(strikes.lapseAt('a')).toBeUndefined()
    strikes.record('a', 'deadline')
    advance(1_000)
    strikes.record('a', 'deadline')
    advance(1_000)
    strikes.record('a', 'deadline')
    advance(1_000)
    strikes.record('a', 'deadline')
    // Four strikes: the first two must age out before it stops failing.
    expect(strikes.lapseAt('a')).toBe(1_000_000 + 1_000 + STRIKE_WINDOW_MS)
  })

  it('forgets an integration entirely', () => {
    const { strikes } = ledger()
    for (let count = 0; count < 3; count++) strikes.record('a', 'deadline')
    strikes.forget('a')
    expect(strikes.failing('a')).toBeUndefined()
  })

  it('tells its listeners when an integration starts failing and when it stops', () => {
    const { strikes } = ledger()
    const heard: string[] = []
    strikes.onChange((id) => { heard.push(id) })
    strikes.record('a', 'deadline')
    strikes.record('a', 'deadline')
    expect(heard).toEqual([])
    strikes.record('a', 'deadline')
    expect(heard).toEqual(['a'])
    strikes.record('a', 'deadline')
    expect(heard).toEqual(['a'])
    strikes.clean('a')
    expect(heard).toEqual(['a', 'a'])
  })

  describe('words', () => {
    it('names the kind of strike in the person\'s words, with the count', () => {
      expect(failingWords({ since: 0, strikes: 3, kind: 'deadline' })).toBe('did not answer 3 times')
      expect(failingWords({ since: 0, strikes: 3, kind: 'malformed' })).toBe('answered in a shape the standard does not allow 3 times')
      expect(failingWords({ since: 0, strikes: 3, kind: 'crash' })).toBe('stopped 3 times')
      expect(failingWords({ since: 0, strikes: 3, kind: 'disagreement' })).toBe('the operators differed on the vault 3 times')
      expect(failingWords({ since: 0, strikes: 3, kind: 'refused' })).toBe('refused a connection 3 times')
      expect(failingWords({ since: 0, strikes: 3, kind: 'mixed' })).toBe('failed 3 times')
    })

    it('reads a kind of mixed strikes as mixed', () => {
      const { strikes } = ledger()
      strikes.record('a', 'deadline')
      strikes.record('a', 'crash')
      expect(strikes.record('a', 'deadline')).toMatchObject({ kind: 'mixed', strikes: 3 })
    })
  })
})
