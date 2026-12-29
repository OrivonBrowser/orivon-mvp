// Why a front of Orivon's did not carry a host on the integration path, as fixed words. A `CONNECT` answered with a refusal drops its body, so the
// sentence the front gave never reaches the page, and the sheet over the tab would blame a tunnel that is not there: the front notes a word for the host and
// port it refused and the sheet asks. A word and a sentence name no site, address or proxy. Pure: no `electron`.

import { ROUTED_NAME_NOT_CARRIED } from './front.js'
import type { RefusalReason } from './integration-counts.js'

export const NAME_PORT_NOT_CARRIED = 'Orivon opens a name over https, or over http on port 80, and on no other port.'
export const NAME_UNDECIDED = 'Orivon could not work out how to reach this name.'
export const NAME_TIMED_OUT = 'Orivon did not get an answer for this name in time.'
export const NAME_NO_PUBLIC_ADDRESS = 'This name points at an address on your own computer or network, which Orivon does not connect to from a name.'
export const NAME_NOT_REACHED = 'Orivon could not connect to this name.'
export const NAME_NEEDS_HTTPS = 'Orivon serves this name over https only. Open it with https.'
export const NAME_BUSY = 'Orivon is looking up too many names at once. Try again in a moment.'

/** What stopped a name: its spelling, its port, plain http for a name the verifier serves over https only, too many asks at once, a chain that gave no answer or too slow a one, an address Orivon will not dial, a connection that failed. */
export type NameRefusalWord = 'spelling' | 'port' | 'secure' | 'busy' | 'undecided' | 'slow' | 'address' | 'unreached'

/** Every word, for a check of what a page was told. */
export const NAME_REFUSAL_WORDS: readonly NameRefusalWord[] = ['spelling', 'port', 'secure', 'busy', 'undecided', 'slow', 'address', 'unreached']

const BY_REASON: Readonly<Partial<Record<RefusalReason, NameRefusalWord>>> = {
  spelling: 'spelling',
  port: 'port',
  busy: 'busy',
  'outcome-failed': 'undecided',
  'outcome-timeout': 'slow',
  'no-public-address': 'address',
  'dial-failed': 'unreached',
  'answer-moved': 'unreached',
  'no-listener': 'secure'
}

/** The sentence of a word. */
export function nameRefusalSentence (word: NameRefusalWord): string {
  switch (word) {
    case 'spelling': return ROUTED_NAME_NOT_CARRIED
    case 'port': return NAME_PORT_NOT_CARRIED
    case 'secure': return NAME_NEEDS_HTTPS
    case 'busy': return NAME_BUSY
    case 'undecided': return NAME_UNDECIDED
    case 'slow': return NAME_TIMED_OUT
    case 'address': return NAME_NO_PUBLIC_ADDRESS
    case 'unreached': return NAME_NOT_REACHED
  }
}

/** Whether `value` is one of the words. */
export function isNameRefusalWord (value: unknown): value is NameRefusalWord {
  return NAME_REFUSAL_WORDS.includes(value as NameRefusalWord)
}

/** How long a refusal is remembered for the sheet, and how many hosts are. */
export const NAME_REFUSAL_MEMORY_MS = 30_000
export const NAME_REFUSALS_REMEMBERED = 256

export interface NameRefusals {
  /** Notes why `host` on `port` was not carried; a reason that has no word (an abandoned connection, a host that is no name's) notes nothing. */
  readonly note: (host: string, port: number, reason: RefusalReason) => void
  /** The word noted for `host` and `port` in the last half minute. */
  readonly reasonFor: (host: string, port: number) => NameRefusalWord | undefined
}

const keyOf = (host: string, port: number): string => `${host.toLowerCase().replace(/\.$/, '')}:${String(port)}`

export function createNameRefusals (now: () => number = Date.now): NameRefusals {
  const seen = new Map<string, { readonly word: NameRefusalWord, readonly at: number }>()
  return {
    note: (host, port, reason) => {
      const word = BY_REASON[reason]
      if (word === undefined) return
      const key = keyOf(host, port)
      seen.delete(key)
      seen.set(key, { word, at: now() })
      while (seen.size > NAME_REFUSALS_REMEMBERED) seen.delete(seen.keys().next().value as string)
    },
    reasonFor: (host, port) => {
      const entry = seen.get(keyOf(host, port))
      return entry !== undefined && now() - entry.at < NAME_REFUSAL_MEMORY_MS ? entry.word : undefined
    }
  }
}
