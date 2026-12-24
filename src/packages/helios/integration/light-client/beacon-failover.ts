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
import { unlessAborted } from '../../../../protocols/resolution/timing.js'
import { correctedNow } from './clock.js'
import { FirstAsk } from './first-ask.js'
import { FINALITY_FRESH_MS, MAX_HEAD_AGE_MS, finalityTimes } from './older-head.js'
import type { HeadWatch } from './older-head.js'
import { CUT_SHORT, NO_ANSWER, failover } from './rpc-failover.js'
import type { CoolingNote, FailoverOptions } from './rpc-failover.js'
import type { Answered, Went } from './server-kind.js'
import { BEACON_HEDGE_MS } from './pace.js'

/** How long the second pass waits out a silence, in times the first: a line slow enough to fail every server once gets longer. */
const PATIENCE = 3

/** How long a server that went silent is asked after the others. */
const SILENT_ASIDE_MS = 60_000

/** How long a server that stopped part way through an answer is asked only for the short ones. */
export const CUT_FOR_MS = 60 * 60_000

/** The answers of a few kilobytes. Every other one (a bootstrap, an update, a block) is over the 16 kB some networks let a connection bring in. */
const SHORT_ANSWER = /\/light_client\/(?:finality|optimistic)_update$/

/** Where the chain's newest block is read from, and a request small enough to try a server with. */
const NEWEST = '/eth/v1/beacon/light_client/finality_update'
const UPDATES = /\/light_client\/updates(?:\?|$)/

/**
 * What `rpc-failover.ts` says of a server there is no use waiting for: nothing listens there, or no route or name leads to it. It gives the system's
 * code only for what this computer itself found, so a proxy that refuses, for want of a sign-in or for any other reason, is not read as this.
 */
const NOBODY_THERE = /\((?:ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH)\)$/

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

const succeeded = (status: number): boolean => status >= 200 && status < 300

/** A success over an error, any error over a 404, and of two old finality updates the newer; otherwise the later. */
function replaces (previous: Answered, next: Answered): boolean {
  const rank = ({ status }: Answered): number => succeeded(status) ? 2 : status === 404 ? 0 : 1
  if (rank(next) !== rank(previous)) return rank(next) > rank(previous)
  return (finalityTimes(next.text)?.signedAt ?? -1) >= (finalityTimes(previous.text)?.signedAt ?? -1)
}

export interface BeaconOptions extends FailoverOptions {
  readonly hedgeAfterMs?: number
  /** Hears what Helios is given, before it is; absent for a client that takes no old block, whose old update is never enough to stop asking. */
  readonly head?: HeadWatch | undefined
}

/**
 * A fetch for Helios's one configured beacon server, which it knows as `name`: each request's path is asked of `servers` in turn.
 * When all of them fail the best answer is returned, so Helios reports that error, or takes the newest of the old finality
 * updates. A 404 is returned only when no server answered anything else, since it says of a bootstrap that no server asked
 * holds it. `silenceMs` is how long a server may send nothing before it is given up on, and `hedgeAfterMs` before the next is
 * asked too. `note` hears how each server's request ended, `undefined` for a good answer.
 *
 * An old finality update of another server is used only when the first cannot be reached, gives nothing in its full time
 * (`first-ask.ts`), or fails again when everybody is asked again.
 */
export function failoverBeacon (servers: readonly string[], name: string, fetch: WebFetch, silenceMs: number, cooled?: CoolingNote, note: (server: string, problem: string | undefined) => void = () => {}, network: LightClientNetwork = 'mainnet', options: BeaconOptions = {}): WebFetch {
  const { head } = options
  const first = servers[0]!
  const several = servers.length > 1
  const addressOf = (server: string, path: string): string => `${server.replace(/\/$/, '')}${path}`
  const alone = new FirstAsk(async (signal) => {
    const response = await unlessAborted(fetch(addressOf(first, NEWEST), { method: 'GET', signal }), signal)
    response.body?.cancel().catch(() => {})
    hears(first, response.ok ? undefined : `answered ${String(response.status)}`)
  }, silenceMs, silenceMs * PATIENCE)
  const hears = (server: string, problem: string | undefined): void => {
    if (several && server === first) {
      if (problem === NO_ANSWER) alone.begin()
      else if (problem === undefined || problem.startsWith('answered')) alone.heard()
    }
    note(server, problem)
  }
  return failover(servers, fetch, {
    addressOf: (server, url) => addressOf(server, url.slice(name.length)),
    // One remembered as unreachable is tried beside the sync, so that it takes its place again as soon as it answers.
    asked: () => { if (several && options.heldBack?.(first) === true) alone.begin() },
    // A server with no other beside it is taken at its word, however old.
    problem: (response, text) => beaconProblem(response, text, several ? network : undefined),
    silence: { asideMs: SILENT_ASIDE_MS },
    cuts: { short: (url) => SHORT_ANSWER.test(url), forMs: CUT_FOR_MS },
    replaces,
    ...(head !== undefined && {
      usable: ({ status, text }: Answered) => succeeded(status) && several && (signedAge(text, network) ?? Number.POSITIVE_INFINITY) <= MAX_HEAD_AGE_MS,
      enough: async ({ answered, ended }: Went, signal: AbortSignal) => {
        const why = ended.get(first)
        if (answered.has(first) || why === undefined) return false
        return NOBODY_THERE.test(why) || ((why === NO_ANSWER || why === CUT_SHORT) && await alone.givesNothing(signal))
      },
      served: async (url: string, { status, text }: Answered, { answered }: Went) => {
        if (!succeeded(status)) return
        if (url.endsWith(NEWEST)) await head.served(text, answered.has(first))
        else if (UPDATES.test(url)) head.updates()
      }
    }),
    waitsOutRateLimits: true,
    nobody: 'no beacon server answered'
  }, hears, { hedgeAfterMs: options.hedgeAfterMs ?? BEACON_HEDGE_MS, attemptTimeoutMs: silenceMs, againAttemptTimeoutMs: silenceMs * PATIENCE }, cooled, options)
}
