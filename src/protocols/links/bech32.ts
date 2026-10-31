// Strict bech32 and bech32m decoding (BIP-173, BIP-350) for the link parsers.
// The input is untrusted text from a page, so every deviation is a refusal:
// mixed case, a character outside the charset, a wrong checksum, a length
// over the caller's limit.

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
const CONSTANT = { bech32: 1, bech32m: 0x2bc830a3 } as const

export type Bech32Variant = keyof typeof CONSTANT

export interface Bech32Decoded {
  /** Lower case. */
  readonly hrp: string
  /** The 5-bit data words, without the checksum. */
  readonly words: readonly number[]
  readonly variant: Bech32Variant
}

function polymod (values: readonly number[]): number {
  let chk = 1
  for (const value of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ value
    for (let i = 0; i < 5; i++) {
      if (((top >>> i) & 1) !== 0) chk ^= GENERATOR[i]!
    }
  }
  return chk >>> 0
}

function hrpExpand (hrp: string): number[] {
  const codes = Array.from(hrp, (char) => char.charCodeAt(0))
  return [...codes.map((c) => c >>> 5), 0, ...codes.map((c) => c & 31)]
}

/** Decodes `text`, or returns undefined for anything that is not a well-formed bech32 or bech32m string of at most `maxLength` characters. */
export function bech32Decode (text: string, maxLength: number): Bech32Decoded | undefined {
  if (text.length < 8 || text.length > maxLength) return undefined
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 33 || code > 126) return undefined
  }
  const lower = text.toLowerCase()
  if (text !== lower && text !== text.toUpperCase()) return undefined
  const separator = lower.lastIndexOf('1')
  if (separator < 1 || separator + 7 > lower.length) return undefined
  const hrp = lower.slice(0, separator)
  const data: number[] = []
  for (const char of lower.slice(separator + 1)) {
    const word = CHARSET.indexOf(char)
    if (word < 0) return undefined
    data.push(word)
  }
  const sum = polymod([...hrpExpand(hrp), ...data])
  const variant: Bech32Variant | undefined = sum === CONSTANT.bech32 ? 'bech32' : sum === CONSTANT.bech32m ? 'bech32m' : undefined
  if (variant === undefined) return undefined
  return { hrp, words: data.slice(0, -6), variant }
}

/** Regroups words of `from` bits into words of `to` bits without padding: a leftover of `from` bits or more, or non-zero padding bits, make it undefined (BIP-173 convertbits with pad false). */
export function regroupBits (words: readonly number[], from: number, to: number): number[] | undefined {
  let acc = 0
  let bits = 0
  const out: number[] = []
  const max = (1 << to) - 1
  for (const word of words) {
    if (word < 0 || word >> from !== 0) return undefined
    acc = (acc << from) | word
    bits += from
    while (bits >= to) {
      bits -= to
      out.push((acc >>> bits) & max)
    }
    acc &= (1 << bits) - 1
  }
  if (bits >= from || acc !== 0) return undefined
  return out
}

/** Whether `text` is made only of bech32 data characters, in one case. */
export function isBech32Data (text: string): boolean {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return false
  for (const char of text.toLowerCase()) if (!CHARSET.includes(char)) return false
  return text.length > 0
}
