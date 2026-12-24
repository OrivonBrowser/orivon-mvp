// Which beacon server answers Helios: the first, and the next when it gives no usable answer (`rpc-failover.ts` holds the passes,
// the cooldowns and the giving up). A finality update that is old is not a usable answer while another server may have a newer one:
// Helios takes the chain's newest block from that request alone, and some servers make a new one only when finality advances, minutes
// apart. Everything a beacon server says is signed by the sync committee and checked by Helios, so
// the server that answers changes whether there is an answer, never whether it is believed.
//
// A request is hedged only while the server asked has sent nothing at all: the first sync is large, and a slow line must not
// carry it twice at once. Once a server has begun to answer it is passed over only when it fails or goes silent part way.

import type { LightClientNetwork } from '../chain-params.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import { correctedNow } from './clock.js'
import { FINALITY_FRESH_MS, MAX_HEAD_AGE_MS, finalityTimes } from './older-head.js'
import { failover } from './rpc-failover.js'
import type { CoolingNote, FailoverOptions } from './rpc-failover.js'
import type { Answered } from './server-kind.js'
import { BEACON_HEDGE_MS } from './pace.js'

/** How long the second pass waits out a silence, in times the first: a line slow enough to fail every server once gets longer. */
const PATIENCE = 3

/** How long a server that went silent is asked after the others. */
const SILENT_ASIDE_MS = 60_000

/** How long a server that stopped part way through an answer is asked only for the short ones. */
export const CUT_FOR_MS = 60 * 60_000

/** The answers of a few kilobytes. Every other one (a bootstrap, an update, a block) is over the 16 kB some networks let a connection bring in. */
const SHORT_ANSWER = /\/light_client\/(?:finality|optimistic)_update$/

/** What is said of a finality update older than `FINALITY_FRESH_MS`. */
export const OLD_FINALITY = 'answered an old finality update'

/** How long ago the finality update `text` was signed, in ms, by the servers' time where this computer's clock is known to be off; `undefined` for any other answer. */
function signedAge (text: string, network: LightClientNetwork): number | undefined {
  const times = finalityTimes(text, network)
  return times === undefined ? undefined : correctedNow(network) - times.signedAt
}

/** A success whose body is JSON, and, with `recent`, not an old finality update. A status, or a code, and never anything the server wrote. */
function beaconProblem (response: Response, text: string, recent: LightClientNetwork | undefined): string | undefined {
  if (!response.ok) return `answered ${String(response.status)}`
  try {
    JSON.parse(text)
  } catch {
    return 'answered something that is not JSON'
  }
  const age = recent === undefined ? undefined : signedAge(text, recent)
  return age !== undefined && age > FINALITY_FRESH_MS ? OLD_FINALITY : undefined
}

/** A success over an error, any error over a 404, and of two old finality updates the newer; otherwise the later. */
function replaces (previous: Answered, next: Answered): boolean {
  const rank = ({ status }: Answered): number => status >= 200 && status < 300 ? 2 : status === 404 ? 0 : 1
  if (rank(next) !== rank(previous)) return rank(next) > rank(previous)
  return (finalityTimes(next.text)?.signedAt ?? -1) >= (finalityTimes(previous.text)?.signedAt ?? -1)
}

export interface BeaconOptions extends FailoverOptions {
  readonly hedgeAfterMs?: number
  readonly finality?: ((text: string, firstAnswered: boolean) => Promise<void>) | undefined
}

/**
 * A fetch for Helios's one configured beacon server, which it knows as `name`: each request's path is asked of `servers` in turn.
 * When all of them fail the best answer is returned, so Helios reports that error, or takes the newest of the old finality
 * updates. A 404 is returned only when no server answered anything else, since it says of a bootstrap that no server asked
 * holds it. `silenceMs` is how long a server may send nothing before it is given up on, and `hedgeAfterMs` before the next is
 * asked too. `note` hears how each server's request ended, `undefined` for a good answer. `options.finality` hears a finality
 * update before it is handed over, and whether the first server answered that request (`older-head.ts`); where it is absent an
 * old one is never enough to stop asking.
 */
export function failoverBeacon (servers: readonly string[], name: string, fetch: WebFetch, silenceMs: number, cooled?: CoolingNote, note: (server: string, problem: string | undefined) => void = () => {}, network: LightClientNetwork = 'mainnet', options: BeaconOptions = {}): WebFetch {
  const { finality } = options
  return failover(servers, fetch, {
    addressOf: (server, url) => `${server.replace(/\/$/, '')}${url.slice(name.length)}`,
    // A server with no other beside it is taken at its word, however old.
    problem: (response, text) => beaconProblem(response, text, servers.length > 1 ? network : undefined),
    silence: { asideMs: SILENT_ASIDE_MS },
    cuts: { short: (url) => SHORT_ANSWER.test(url), forMs: CUT_FOR_MS },
    replaces,
    ...(finality !== undefined && {
      settled: ({ status, text }: Answered) => status >= 200 && status < 300 && servers.length > 1 && (signedAge(text, network) ?? Number.POSITIVE_INFINITY) <= MAX_HEAD_AGE_MS,
      served: async (url: string, { status, text }: Answered, answered: ReadonlySet<string>) => {
        if (status >= 200 && status < 300 && url.endsWith('/finality_update')) await finality(text, answered.has(servers[0]!))
      }
    }),
    waitsOutRateLimits: true,
    nobody: 'no beacon server answered'
  }, note, { hedgeAfterMs: options.hedgeAfterMs ?? BEACON_HEDGE_MS, attemptTimeoutMs: silenceMs, againAttemptTimeoutMs: silenceMs * PATIENCE }, cooled, options)
}
