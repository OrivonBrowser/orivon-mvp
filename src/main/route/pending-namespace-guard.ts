// What Chromium's web-request events cancel before any lookup in a session. A namespace an installed resolver claims but Chromium was
// not told to send to the verifier at launch is pending: Chromium reads its resolver rules once, so a name under it would be looked up
// in DNS and, in a tunnel, sent on to the exit, until the next start. In a session that follows the computer, a name on the integration
// path that the session's own script does not send to the name front is held too (`name-fence.ts` says which), since the computer's
// proxy or DNS would take it. The sheet over the tab says to restart for the first. Pure: no `electron`, the sessions are handed in.

import type { ProtocolAddresses } from '../../protocols/address.js'
import { MinuteCap } from '../diagnostics/minute-cap.js'
import type { MinuteCapOptions } from '../diagnostics/minute-cap.js'
import type { WebRequestOwner } from '../sessions/web-request-owner.js'
import { createLoadRefusals, loadRefusals } from './load-refusals.js'
import type { LoadRefusals } from './load-refusals.js'

/** Where a pending guard runs among a session's `onBeforeRequest` handlers: with the onion guard, after the main-frame guard (-2) and the hold on a session not yet pointed (-1). */
export const PENDING_GUARD_ORDER = 0

/** The schemes a page reaches a host over. */
const SCHEMES = ['http', 'https', 'ws', 'wss']

/** Why a request is held: its name is under a namespace that opens after the next start, it is on the integration path and the session's script does not send it to the name front, or it is on the integration path and the computer's proxy asked for a sign-in Orivon cannot pass on. */
export type Hold =
  | { readonly kind: 'pending', readonly namespace: string }
  | { readonly kind: 'uncarried' }
  | { readonly kind: 'sign-in' }

/** Whether `host` is one the verifier serves or is to serve (mapped or claimed), in any spelling, the root dot however many included: no tunnel carries it and no fetch is made for it. */
export function heldHost (host: string, table: Pick<ProtocolAddresses, 'namesClaimedHost'>): boolean {
  return table.namesClaimedHost(host)
}

/** The namespace (`.orv`) `host` is pending for, in any spelling (the root dot however many times, an empty label), or undefined when it is not: a mapped name goes to the verifier, an unclaimed one is any other host's. */
export function pendingNamespaceOfHost (host: string, table: Pick<ProtocolAddresses, 'pendingSuffixOf'>): string | undefined {
  const suffix = table.pendingSuffixOf(host)
  return suffix === undefined ? undefined : `.${suffix}`
}

/** The namespace (`.orv`) a request for `url` is held for, or undefined when the request is for no pending name. */
export function pendingNamespaceOf (url: string, table: Pick<ProtocolAddresses, 'pendingSuffixOf'>): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (!SCHEMES.includes(parsed.protocol.slice(0, -1))) return undefined
  return pendingNamespaceOfHost(parsed.hostname, table)
}

/** Every scheme a page reaches a host over, for any host: a match pattern cannot spell every form Chromium takes for a name (several root dots, a port, user information), so the guard's test, not a pattern, tells a pending name. */
export const PENDING_FILTER_URLS: readonly string[] = SCHEMES.map((scheme) => `${scheme}://*/*`)

/** The loads this run held, by the namespace each was held for: shared by the guard on every session and the sheet. */
export const pendingRefusals: LoadRefusals<string> = createLoadRefusals<string>()

/** What the guard reads of the address table. */
export type PendingTable = Pick<ProtocolAddresses, 'pendingSuffixOf'>

export interface PendingGuard<Target extends object> {
  /** Guards `target` from now on; a session already attached is left as it is. */
  readonly attach: (target: Target) => void
}

/** The held main-frame loads a minute that are written down. */
export const HELD_LOADS_LOGGED_PER_MINUTE = 5

export interface PendingGuardOptions<Target extends object = object> {
  /** Where the line for a held main-frame load goes; main's log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
  /** Why `target` holds a request for `host` back, or undefined when it does not (`name-fence.ts`). Every session holds a name under a pending namespace when left out. */
  readonly holds?: (target: Target, host: string) => Hold | undefined
}

/**
 * The handler that cancels a held name, on each session attached to it, through that session's web-request owner. Its filter is every
 * page scheme for any host, since a match pattern cannot spell every form of a name Chromium looks up; its test tells a held name, and a
 * request for any other host passes it on as it came. A held main-frame load is remembered for the sheet over the tab and leaves one
 * line in the log, naming the namespace for a pending name and no host for any, at most `HELD_LOADS_LOGGED_PER_MINUTE` a minute.
 */
export function createPendingGuard<Target extends object> (table: PendingTable, ownerOf: (target: Target) => Pick<WebRequestOwner, 'onBeforeRequest'>, refusals: LoadRefusals<string>, options: PendingGuardOptions<Target> = {}): PendingGuard<Target> {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const cap = new MinuteCap({ ...options.clock, limit: HELD_LOADS_LOGGED_PER_MINUTE, leftOut: (count) => { log(`[route] ${String(count)} more loads of names held back in the last minute`) } })
  const holds = options.holds ?? ((_target: Target, host: string): Hold | undefined => {
    const namespace = pendingNamespaceOfHost(host, table)
    return namespace === undefined ? undefined : { kind: 'pending', namespace }
  })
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
    if (hold.kind === 'pending') {
      refusals.note(contentsId, url, hold.namespace)
      if (cap.admit()) log(`[route] held a load of a name under ${hold.namespace}, which opens after the next start`)
      return
    }
    loadRefusals.note(contentsId, url, hold.kind === 'sign-in' ? 'sign-in' : 'unsure')
    if (cap.admit()) log(hold.kind === 'sign-in' ? '[route] held a load of a name on the integration path: the computer\'s proxy needs a sign-in Orivon cannot pass on' : '[route] held a load of a name on the integration path that the session\'s proxy setting does not send to the name front')
  }

  return {
    attach (target) {
      if (attached.has(target)) return
      attached.add(target)
      ownerOf(target).onBeforeRequest(PENDING_GUARD_ORDER, { urls: [...PENDING_FILTER_URLS] }, (url) => heldIn(target, url) !== undefined, (details, current) => {
        const hold = heldIn(target, details.url)
        if (hold === undefined) return current
        if (details.resourceType === 'mainFrame') note(hold, details.webContentsId, details.url)
        return { cancel: true }
      })
    }
  }
}
