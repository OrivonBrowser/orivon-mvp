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
