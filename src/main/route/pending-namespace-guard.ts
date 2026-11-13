// A namespace an installed resolver claims but Chromium was not told to send to the verifier at launch is pending: Chromium reads
// its resolver rules once, so a name under it would be looked up in DNS and, in a tunnel, sent on to the exit, until the next
// start. Every request Chromium's web-request events see for such a name is cancelled before any lookup, in every session, and
// the sheet over the tab says to restart. Pure: no `electron`, the sessions are handed in.

import type { ProtocolAddresses } from '../../protocols/address.js'
import { MinuteCap } from '../diagnostics/minute-cap.js'
import type { MinuteCapOptions } from '../diagnostics/minute-cap.js'
import type { WebRequestOwner, WebRequestHandlerHandle } from '../sessions/web-request-owner.js'
import { createLoadRefusals } from './load-refusals.js'
import type { LoadRefusals } from './load-refusals.js'

/** Where a pending guard runs among a session's `onBeforeRequest` handlers: with the onion guard, after the main-frame guard (-2) and the hold on a session not yet pointed (-1). */
export const PENDING_GUARD_ORDER = 0

/** The schemes a page reaches a host over. */
const SCHEMES = ['http', 'https', 'ws', 'wss']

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
export type PendingTable = Pick<ProtocolAddresses, 'pendingSuffixOf' | 'pendingNamespaces' | 'onClaimsChanged'>

export interface PendingGuard<Target extends object> {
  /** Guards `target` while some namespace is pending, now and after each change of the claim; a session already attached is left as it is. */
  readonly attach: (target: Target) => void
  /** Starts following the claim: every attached session gets the handler when a namespace becomes pending and loses it when none is. Returns how to stop. */
  readonly follow: () => () => void
}

/** The held main-frame loads a minute that are written down. */
export const HELD_LOADS_LOGGED_PER_MINUTE = 5

export interface PendingGuardOptions<Target extends object = object> {
  /** Where the line for a held main-frame load goes; main's log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
  /** Whether `target` carries `host` itself, so the name is not held there: a session on a composed script has the name front carry a pending name, where a session on the system's own config or a copy would look it up. Holds everywhere when left out. */
  readonly releases?: (target: Target, host: string) => boolean
}

/**
 * The handler that cancels a pending name, on each session attached to it, through that session's web-request owner. It is on
 * a session while some namespace is pending and off it otherwise. Its filter is every page scheme for any host, since a match
 * pattern cannot spell every form of a name Chromium looks up; its test tells a pending name, and a request for any other host
 * passes it on as it came. Each held main-frame load leaves one line in the log, naming the namespace and never the host, at
 * most `HELD_LOADS_LOGGED_PER_MINUTE` a minute.
 */
export function createPendingGuard<Target extends object> (table: PendingTable, ownerOf: (target: Target) => Pick<WebRequestOwner, 'onBeforeRequest'>, refusals: LoadRefusals<string>, options: PendingGuardOptions<Target> = {}): PendingGuard<Target> {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const cap = new MinuteCap({ ...options.clock, limit: HELD_LOADS_LOGGED_PER_MINUTE, leftOut: (count) => { log(`[route] ${String(count)} more loads of names under a namespace that opens after a restart were held in the last minute`) } })
  /** The handler on each attached session, or null while none is pending. */
  const handles = new WeakMap<Target, WebRequestHandlerHandle | null>()
  const attached = new Set<WeakRef<Target>>()
  /** The pending namespace of a request for `url` in `target`, or undefined when the request is for none or the session carries it. */
  const heldIn = (target: Target, url: string): string | undefined => {
    const namespace = pendingNamespaceOf(url, table)
    if (namespace === undefined || options.releases === undefined) return namespace
    try {
      return options.releases(target, new URL(url).hostname) ? undefined : namespace
    } catch {
      return namespace
    }
  }

  const fit = (target: Target): void => {
    const handle = handles.get(target) ?? null
    const pending = table.pendingNamespaces().length > 0
    if (pending && handle === null) {
      handles.set(target, ownerOf(target).onBeforeRequest(PENDING_GUARD_ORDER, { urls: [...PENDING_FILTER_URLS] }, (url) => heldIn(target, url) !== undefined, (details, current) => {
        const namespace = heldIn(target, details.url)
        if (namespace === undefined) return current
        if (details.resourceType === 'mainFrame') {
          refusals.note(details.webContentsId, details.url, namespace)
          if (cap.admit()) log(`[route] held a load of a name under ${namespace}, which opens after the next start`)
        }
        return { cancel: true }
      }))
    } else if (!pending && handle !== null) {
      handle.remove()
      handles.set(target, null)
    } else {
      handles.set(target, handle)
    }
  }

  return {
    attach (target) {
      if (handles.has(target)) return
      attached.add(new WeakRef(target))
      fit(target)
    },
    follow () {
      return table.onClaimsChanged(() => {
        for (const ref of [...attached]) {
          const target = ref.deref()
          if (target === undefined) attached.delete(ref)
          else fit(target)
        }
      })
    }
  }
}
