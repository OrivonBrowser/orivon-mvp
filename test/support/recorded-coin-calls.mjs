// The coin library's functions a core test once built its input with, and how an argument and a result are written down. `record-coin-bytes.mjs`
// computes the values; `recorded-coin-bytes.ts` reads them.
export const encodeArg = (value) => {
  if (typeof value === 'bigint') return { n: value.toString() }
  if (value instanceof Uint8Array) return { x: Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('') }
  return value
}

export const decode = (value) => {
  if (value !== null && typeof value === 'object') {
    if ('n' in value) return BigInt(value.n)
    if ('x' in value) return Uint8Array.from(value.x.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
  }
  return value
}

export const keyOf = (args) => JSON.stringify(args.map(encodeArg))
