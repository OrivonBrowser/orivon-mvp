// What a bridge did, as counts and fixed words, for `orivon://report`: how it took each host on the integration path (the name front's words), how many
// other connections it carried and how many of those it made straight, what it refused for each word, and how many times the computer's proxy asked for
// a sign-in. Never a host, an address, a URL or a proxy entry. Pure: no `electron`.

import { createFrontCounts, registerFrontCounts } from '../integration-counts.js'
import type { FrontCounts, FrontReading } from '../integration-counts.js'
import { REFUSAL_WORDS } from '../name-relay/relay-failures.js'
import type { RefusalWord } from '../name-relay/relay-failures.js'
import type { BridgeCounting } from './bridge-opener.js'

/** What a report says of the bridge. */
export interface BridgeReading {
  /** Whether its listener is up. */
  readonly listening: boolean
  /** The hosts on the integration path, as the name front's opener took them. */
  readonly integration: Pick<FrontReading, 'content' | 'address' | 'engine' | 'refused' | 'lastRefusal'>
  /** Every other host: connections carried, and the ones of them made straight to an address (the rest went to a proxy by name). */
  readonly ordinary: { readonly carried: number, readonly direct: number }
  /** Connections each word stopped, on either road. */
  readonly refused: Readonly<Record<RefusalWord, number>>
  /** How many times the computer's proxy answered a connection with a request for a sign-in. */
  readonly signIns: number
  /** How many times a session was given the bridge's sign-in in advance, and how many of those did not get it (a request of Orivon's own made there meets the proxy's challenge). */
  readonly priming: { readonly done: number, readonly failed: number }
}

export interface BridgeCounts extends BridgeCounting {
  /** Where the name chain's opener counts the hosts on the integration path, registered with the report under the label `bridge`. */
  readonly front: FrontCounts
  /** A connection of an ordinary host was made straight to an address. */
  readonly direct: () => void
  /** A session was given the bridge's sign-in in advance: `ok` says whether it got it. */
  readonly primed: (ok: boolean) => void
  readonly reading: () => BridgeReading
}

/** `listening` says whether the bridge's listener is up now. */
export function createBridgeCounts (listening: () => boolean): BridgeCounts {
  const front = registerFrontCounts(createFrontCounts('bridge', listening))
  const refused = Object.fromEntries(REFUSAL_WORDS.map((word) => [word, 0])) as Record<RefusalWord, number>
  let carried = 0
  let direct = 0
  let signIns = 0
  let primed = 0
  let primingFailed = 0
  return {
    front,
    ordinary: () => { carried += 1 },
    direct: () => { direct += 1 },
    refused: (word) => { refused[word] += 1 },
    signIn: () => { signIns += 1 },
    primed: (ok) => { if (ok) primed += 1; else primingFailed += 1 },
    reading: () => {
      const { content, address, engine, refused: integrationRefused, lastRefusal } = front.reading()
      return { listening: listening(), integration: { content, address, engine, refused: integrationRefused, lastRefusal }, ordinary: { carried, direct }, refused: { ...refused }, signIns, priming: { done: primed, failed: primingFailed } }
    }
  }
}
