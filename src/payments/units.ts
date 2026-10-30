/** Decimal strings to base units and back, in integers only. */

/** Wide enough for any token amount, narrow enough that a product of two stays inside 256 bits. */
export const MAX_UNITS = 2n ** 128n - 1n

export const MAX_DECIMALS = 36

export type ParsedUnits = { readonly ok: true; readonly units: bigint } | { readonly ok: false; readonly reason: 'malformed' | 'too-precise' | 'zero' | 'too-large' }

/** `25.00` with 6 decimals is 25000000n. A value below one base unit is refused, never rounded to zero. */
export function parseUnits(value: string, decimals: number): ParsedUnits {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) return { ok: false, reason: 'malformed' }
  const match = /^(\d{1,60})(?:\.(\d{1,60}))?$/.exec(value)
  if (match === null) return { ok: false, reason: 'malformed' }
  const fraction = match[2] ?? ''
  const significant = fraction.replace(/0+$/, '')
  if (significant.length > decimals) return { ok: false, reason: 'too-precise' }
  const units = BigInt((match[1] ?? '0') + significant.padEnd(decimals, '0'))
  if (units === 0n) return { ok: false, reason: 'zero' }
  if (units > MAX_UNITS) return { ok: false, reason: 'too-large' }
  return { ok: true, units }
}

export function formatUnits(units: bigint, decimals: number): string {
  const digits = units.toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '')
  return fraction === '' ? whole : `${whole}.${fraction}`
}

export function isUnits(value: unknown): value is bigint {
  return typeof value === 'bigint' && value > 0n && value <= MAX_UNITS
}
