import { describe, expect, it } from 'vitest'
import { formatUnits, isUnits, MAX_UNITS, parseUnits } from '../units.js'

describe('decimal strings to base units', () => {
  it('reads whole and fractional values with the asset decimals', () => {
    expect(parseUnits('25.00', 6)).toEqual({ ok: true, units: 25_000_000n })
    expect(parseUnits('0.000001', 6)).toEqual({ ok: true, units: 1n })
    expect(parseUnits('1', 18)).toEqual({ ok: true, units: 10n ** 18n })
    expect(parseUnits('7', 0)).toEqual({ ok: true, units: 7n })
    expect(parseUnits('0.50000000', 8)).toEqual({ ok: true, units: 50_000_000n })
  })

  it('is exact past what a double can hold', () => {
    expect(parseUnits('9007199254740993.1', 1)).toEqual({ ok: true, units: 90071992547409931n })
  })

  it('refuses what it would have to round, and what is not a plain decimal', () => {
    expect(parseUnits('0.0000001', 6)).toEqual({ ok: false, reason: 'too-precise' })
    expect(parseUnits('1.5', 0)).toEqual({ ok: false, reason: 'too-precise' })
    expect(parseUnits('0', 6)).toEqual({ ok: false, reason: 'zero' })
    expect(parseUnits('0.000000', 6)).toEqual({ ok: false, reason: 'zero' })
    for (const bad of ['', '.5', '5.', '-1', '+1', '1e3', '0x10', ' 1', '1 ', 'NaN', '1,5', '١']) expect(parseUnits(bad, 6)).toEqual({ ok: false, reason: 'malformed' })
    expect(parseUnits('1', -1)).toEqual({ ok: false, reason: 'malformed' })
    expect(parseUnits('1', 1.5)).toEqual({ ok: false, reason: 'malformed' })
    expect(parseUnits('1', 99)).toEqual({ ok: false, reason: 'malformed' })
  })

  it('refuses a value too large for the field', () => {
    expect(parseUnits('9'.repeat(50), 0)).toEqual({ ok: false, reason: 'too-large' })
    expect(parseUnits('1'.repeat(61), 0)).toEqual({ ok: false, reason: 'malformed' })
  })

  it('formats back', () => {
    expect(formatUnits(25_000_000n, 6)).toBe('25')
    expect(formatUnits(1n, 6)).toBe('0.000001')
    expect(formatUnits(12_345_000n, 6)).toBe('12.345')
    expect(formatUnits(7n, 0)).toBe('7')
  })

  it('accepts a positive bigint within the field as units, and nothing else', () => {
    expect(isUnits(1n)).toBe(true)
    expect(isUnits(MAX_UNITS)).toBe(true)
    for (const bad of [0n, -1n, MAX_UNITS + 1n, 1, '1', undefined, null]) expect(isUnits(bad)).toBe(false)
  })
})
