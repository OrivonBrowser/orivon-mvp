// Percent-decoding as web3:// clients do it: a path segment is decoded as it stands, a query part as a form (a plus is a space).
// The bytes must be UTF-8; a `%` that is not followed by two hexadecimal digits is an error.

import { strictText } from './bytes.js'
import { Web3Error } from './errors.js'

const encoder = new TextEncoder()

/** `form: true` turns a plus into a space first. */
export function percentDecode (text: string, options: { readonly form?: boolean } = {}): string {
  const source = options.form === true ? text.replaceAll('+', ' ') : text
  if (!source.includes('%')) return source
  const bytes: number[] = []
  for (let i = 0; i < source.length; i++) {
    const char = source.charAt(i)
    if (char !== '%') {
      for (const byte of encoder.encode(char)) bytes.push(byte)
      continue
    }
    const hex = source.slice(i + 1, i + 3)
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Web3Error('invalid-url', { reason: 'percent-encoding' })
    bytes.push(parseInt(hex, 16))
    i += 2
  }
  const decoded = strictText(Uint8Array.from(bytes))
  if (decoded === null) throw new Web3Error('invalid-url', { reason: 'percent-encoding', detail: 'not UTF-8' })
  return decoded
}
