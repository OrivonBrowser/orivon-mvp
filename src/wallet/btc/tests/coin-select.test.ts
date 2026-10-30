import { describe, expect, it } from 'vitest'
import { feeFor, MAX_SEARCH_TRIES, selectCoins, type Candidate, type SelectParams } from '../coin-select.js'

const WPKH = 68
const coin = (sats: number, inputVBytes = WPKH): Candidate => ({ sats, inputVBytes })
const params = (candidates: Candidate[], targetSats: number, extra: Partial<SelectParams> = {}): SelectParams => ({
  candidates, targetSats, feeRate: 10, baseVBytes: 42, changeVBytes: 31, dustSats: 294, maxInputs: 100, ...extra
})

describe('feeFor', () => {
  it('rounds up and ignores float noise', () => {
    expect(feeFor(100, 1.1)).toBe(110)
    expect(feeFor(68, 1.1)).toBe(75)
    expect(feeFor(141, 1)).toBe(141)
    expect(feeFor(1, 0.5)).toBe(1)
  })
})

describe('selectCoins', () => {
  it('finds a selection with no change when one lands inside the window', () => {
    // target 50_000 + fee for 42 vB; one input of 68 vB costs 680, so a coin of 51_100 leaves 0 to spare
    const exactCoin = 50_000 + 420 + 680
    const result = selectCoins(params([coin(10_000), coin(exactCoin), coin(90_000)], 50_000))
    expect(result).toEqual({ ok: true, picked: [1], feeSats: 1100, changeSats: 0 })
  })

  it('accepts a little excess as fee instead of making change below what the change would cost', () => {
    const result = selectCoins(params([coin(50_000 + 420 + 680 + 300)], 50_000))
    expect(result).toEqual({ ok: true, picked: [0], feeSats: 1400, changeSats: 0 })
  })

  it('makes change when nothing fits exactly, and pays exactly the asked rate for the full transaction', () => {
    const result = selectCoins(params([coin(100_000)], 30_000))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const vbytes = 42 + WPKH + 31
    expect(result.feeSats).toBe(vbytes * 10)
    expect(result.changeSats).toBe(100_000 - 30_000 - vbytes * 10)
    expect(result.changeSats + result.feeSats + 30_000).toBe(100_000)
  })

  it('searches for the combination with the least excess', () => {
    const coins = [coin(20_000), coin(30_000), coin(25_000), coin(5_000)]
    const target = 20_000 + 5_000 - 420 - 2 * 680
    const result = selectCoins(params(coins, target))
    expect(result.ok && result.picked).toEqual([0, 3])
    expect(result.ok && result.changeSats).toBe(0)
  })

  it('drops change that would be dust into the fee', () => {
    const needed = 10_000 + 420 + 680 + 310 + 100
    const result = selectCoins(params([coin(needed)], 10_000))
    expect(result).toMatchObject({ ok: true, changeSats: 0 })
    if (result.ok) expect(result.feeSats).toBe(needed - 10_000)
  })

  it('ignores a coin that costs more to spend than it holds', () => {
    expect(selectCoins(params([coin(600)], 100))).toEqual({ ok: false, reason: 'insufficient' })
    expect(selectCoins(params([coin(600), coin(60_000)], 1_000))).toMatchObject({ ok: true, picked: [1] })
  })

  it('refuses when the coins cannot cover the target and the fee', () => {
    expect(selectCoins(params([coin(10_000), coin(20_000)], 29_000))).toEqual({ ok: false, reason: 'insufficient' })
    expect(selectCoins(params([], 1))).toEqual({ ok: false, reason: 'insufficient' })
  })

  it('refuses a selection that would need more inputs than the limit', () => {
    const coins = Array.from({ length: 10 }, () => coin(5_000))
    expect(selectCoins(params(coins, 30_000, { maxInputs: 3 }))).toEqual({ ok: false, reason: 'too-many-inputs' })
    expect(selectCoins(params(coins, 30_000, { maxInputs: 10 })).ok).toBe(true)
  })

  it('charges more for a bigger input, so a taproot coin is preferred to a legacy one of the same value', () => {
    const result = selectCoins(params([coin(60_000, 148), coin(60_000, 58)], 50_000))
    expect(result).toMatchObject({ ok: true, picked: [1] })
  })

  it('answers the same for the same coins in any order', () => {
    const coins = [coin(12_345), coin(54_321), coin(7_777), coin(33_333), coin(21_000)]
    const target = 60_000
    const a = selectCoins(params(coins, target))
    const b = selectCoins(params([...coins].reverse(), target))
    expect(a.ok && b.ok).toBe(true)
    const sum = (result: typeof a, list: Candidate[]) => result.ok ? result.picked.reduce((total, at) => total + (list[at]?.sats ?? 0), 0) : 0
    expect(sum(a, coins)).toBe(sum(b, [...coins].reverse()))
  })

  it('falls back to accumulating when the exact search finds nothing, and does not hang on many equal coins', () => {
    const coins = Array.from({ length: 60 }, () => coin(10_007))
    const started = Date.now()
    const result = selectCoins(params(coins, 123_456))
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.picked.length).toBeGreaterThan(12)
    expect(MAX_SEARCH_TRIES).toBeGreaterThan(0)
  })

  it('never selects a coin twice', () => {
    const coins = [coin(40_000), coin(40_000), coin(40_000)]
    const result = selectCoins(params(coins, 70_000))
    expect(result.ok && new Set(result.picked).size).toBe(result.ok && result.picked.length)
  })
})
