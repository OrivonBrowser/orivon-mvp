// Encoders the link tests build their vectors with. Vectors from a spec are written out literally in the tests;
// these make the ones a spec only describes (a length, a variant, a TLV layout), never the ones a parser is judged by.

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]

function polymod (values: readonly number[]): number {
  let chk = 1
  for (const value of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ value
    for (let i = 0; i < 5; i++) if (((top >>> i) & 1) !== 0) chk ^= GENERATOR[i]!
  }
  return chk >>> 0
}

export function bech32Of (hrp: string, words: readonly number[], variant: 'bech32' | 'bech32m' = 'bech32'): string {
  const codes = Array.from(hrp, (c) => c.charCodeAt(0))
  const expanded = [...codes.map((c) => c >>> 5), 0, ...codes.map((c) => c & 31)]
  const mod = polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ (variant === 'bech32' ? 1 : 0x2bc830a3)
  const checksum = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31)
  return `${hrp}1${[...words, ...checksum].map((w) => CHARSET[w]).join('')}`
}

export function wordsOf (bytes: readonly number[]): number[] {
  const out: number[] = []
  let acc = 0
  let bits = 0
  for (const byte of bytes) {
    acc = (acc << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out.push((acc >>> bits) & 31)
    }
    acc &= (1 << bits) - 1
  }
  if (bits > 0) out.push((acc << (5 - bits)) & 31)
  return out
}

export const hexBytes = (hex: string): number[] => Array.from(Buffer.from(hex, 'hex'))
export const asciiBytes = (text: string): number[] => Array.from(Buffer.from(text, 'ascii'))

/** A type-length-value entry. */
export function tlv (type: number, value: readonly number[]): number[] {
  return [type, value.length, ...value]
}

/** The bech32 string of `bytes` under `hrp`. */
export function nip19 (hrp: string, bytes: readonly number[]): string {
  return bech32Of(hrp, wordsOf(bytes))
}
