// The headers of a resource-request answer, read into the form `PROTOCOL_0_1` carries: names in lower case, the last of a name
// winning, every name and value one a host can send. The contract chose them, so what cannot be sent is a bad answer, not a guess.

import { Web3Error } from './errors.js'
import { LIMITS } from './limits.js'

export interface Header {
  readonly name: string
  readonly value: string
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
const PRINTABLE = /^[\x20-\x7e]*$/

/** The header the next chunk of a body is named in. It belongs to the walk and is never served. */
export const NEXT_CHUNK = 'web3-next-chunk'

/** Set by the host from the bytes it serves, so a contract's value is of no use. */
const DROPPED = new Set([NEXT_CHUNK, 'content-length'])

const bad = (detail: string): Web3Error => new Web3Error('bad-answer', { reason: 'header', step: 'request', detail })

/** The headers of an answer by lower-case name, the last value of a name winning, in the order each name first appeared. */
export function readHeaders (pairs: readonly (readonly [string, string])[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const [rawName, value] of pairs) {
    const name = rawName.toLowerCase()
    if (name.length > LIMITS.headerNameChars || !TOKEN.test(name)) throw bad('a header name that cannot be sent')
    if (value.length > LIMITS.headerValueChars || !PRINTABLE.test(value)) throw bad('a header value that cannot be sent')
    found.set(name, value)
  }
  return found
}

/** What an answer serves: its headers less the ones the client or the host owns, at most `LIMITS.headers` of them less the `reserve` the client adds itself. */
export function servedHeaders (found: ReadonlyMap<string, string>, reserve = 0): Header[] {
  const served: Header[] = []
  for (const [name, value] of found) if (!DROPPED.has(name)) served.push({ name, value })
  if (served.length > LIMITS.headers - reserve) throw bad(`more than ${LIMITS.headers} headers`)
  return served
}
