// What Chromium's web-request events cancel before any lookup in a session. A session that follows the computer holds a name on the integration
// path that its own script does not send to the name front (`name-fence.ts` says which), since the computer's proxy or DNS would take it.
// Pure: no `electron`, the sessions are handed in.

import { createCancelLog } from '../diagnostics/cancel-log.js'
import { MinuteCap } from '../diagnostics/minute-cap.js'
import type { MinuteCapOptions } from '../diagnostics/minute-cap.js'
import type { WebRequestOwner } from '../sessions/web-request-owner.js'
import { loadRefusals } from './load-refusals.js'

/** Where the hold guard runs among a session's `onBeforeRequest` handlers: after the main-frame guard (-2), the hold on a session not yet pointed (-1), the found-domain fence (`FENCE_ORDER` in `found-domain-fence.ts`) and the guard for names the verifier serves (-0.5). */
export const HOLD_GUARD_ORDER = 0

/** The schemes a page reaches a host over. */
const SCHEMES = ['http', 'https', 'ws', 'wss']

/** Why a request is held: it is on the integration path and the session's script does not send it to the name front, or it is on the integration path and the computer's proxy asked for a sign-in Orivon cannot pass on. */
export type Hold =
  | { readonly kind: 'uncarried' }
  | { readonly kind: 'sign-in' }

/** Every scheme a page reaches a host over, for any host: a match pattern cannot spell every form Chromium takes for a name (several root dots, a port, user information), so the guard's test, not a pattern, tells a held name. */
export const HOLD_FILTER_URLS: readonly string[] = SCHEMES.map((scheme) => `${scheme}://*/*`)

export interface NameHoldGuard<Target extends object> {
  /** Guards `target` from now on; a session already attached is left as it is. */
  readonly attach: (target: Target) => void
}

/** The held main-frame loads a minute that are written down. */
export const HELD_LOADS_LOGGED_PER_MINUTE = 5

export interface NameHoldGuardOptions {
  /** Where the line for a held main-frame load goes; main's log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
}

/**
 * The handler that cancels a held name, on each session attached to it, through that session's web-request owner. Its filter is every
 * page scheme for any host, since a match pattern cannot spell every form of a name Chromium looks up; its test tells a held name, and a
 * request for any other host passes it on as it came. A held main-frame load is remembered for the sheet over the tab and leaves one
 * line in the log, naming no host, at most `HELD_LOADS_LOGGED_PER_MINUTE` a minute. `holds` says why `target` holds a request for `host` back, or
 * undefined when it does not (`name-fence.ts`).
 */
export function createNameHoldGuard<Target extends object> (holds: (target: Target, host: string) => Hold | undefined, ownerOf: (target: Target) => Pick<WebRequestOwner, 'onBeforeRequest'>, options: NameHoldGuardOptions = {}): NameHoldGuard<Target> {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const cap = new MinuteCap({ ...options.clock, limit: HELD_LOADS_LOGGED_PER_MINUTE, leftOut: (count) => { log(`[route] ${String(count)} more loads of names held back in the last minute`) } })
  const cancelled = createCancelLog('[route] a request for a name that may be held could not be judged, so it was cancelled')
  const attached = new WeakSet<Target>()
  /** The hold on a request for `url` in `target`, or undefined when the request is for a name the session carries or for none this holds. */
  const heldIn = (target: Target, url: string): Hold | undefined => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return undefined
    }
    if (!SCHEMES.includes(parsed.protocol.slice(0, -1))) return undefined
    return holds(target, parsed.hostname)
  }
  /** Notes a held main-frame load for the sheet and the log. */
  const note = (hold: Hold, contentsId: number | undefined, url: string): void => {
    loadRefusals.note(contentsId, url, hold.kind === 'sign-in' ? 'sign-in' : 'unsure')
    if (cap.admit()) log(hold.kind === 'sign-in' ? '[route] held a load of a name on the integration path: the computer\'s proxy needs a sign-in Orivon cannot pass on' : '[route] held a load of a name on the integration path that the session\'s proxy setting does not send to the name front')
  }

  return {
    attach (target) {
      if (attached.has(target)) return
      attached.add(target)
      ownerOf(target).onBeforeRequest(HOLD_GUARD_ORDER, { urls: [...HOLD_FILTER_URLS] }, (url) => heldIn(target, url) !== undefined, (details, current) => {
        try {
          const hold = heldIn(target, details.url)
          if (hold === undefined) return current
          if (details.resourceType === 'mainFrame') note(hold, details.webContentsId, details.url)
          return { cancel: true }
        } catch (error) {
          // The composer takes a failing handler for "no opinion", which is a pass: a guard that cannot tell cancels.
          cancelled(error)
          return { cancel: true }
        }
      })
    }
  }
}
