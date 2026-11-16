// What keeps a name under a found domain (`../../protocols/found-domains.ts`) to the sessions that go through its carrier: the person's own SOCKS5 proxy, or the tunnel
// integration the domain was found for. Any other session would look the name up on its own route, which tells a resolver that does not hold it what the person is
// about to open, or sends the tab to whatever such a resolver answers; so the request is cancelled before anything is resolved. A domain switched off is refused on every
// route, its carrier's included. Pure: no `electron`, the sessions and the record are handed in.

import { MinuteCap } from '../diagnostics/minute-cap.js'
import type { MinuteCapOptions } from '../diagnostics/minute-cap.js'
import type { FoundDomain } from '../../protocols/found-domains.js'
import type { WebRequestOwner } from '../sessions/web-request-owner.js'
import { loadRefusals } from './load-refusals.js'
import type { FoundRefusal } from './load-refusals.js'
import type { TunnelKind } from './route-state.js'

/** How a session sends: the tunnel of the front it is pointed at, `held` when it is stopped, undefined when it follows the system (`RouteController.tunnelOf`). */
export type SessionRoute = TunnelKind | 'held' | undefined

/** Where the fence runs among a session's `onBeforeRequest` handlers: after the main-frame guard (-2) and the hold on a session not yet pointed (-1), so a session coming up through the carrier is judged by the tunnel it ends up on, and ahead of the hold on a name on the integration path (0), which a domain switched off would otherwise be taken for. */
export const FENCE_ORDER = 0

/** The schemes a page reaches a host over. */
const SCHEMES = ['http', 'https', 'ws', 'wss']

/** Every scheme a page reaches a host over, for any host: no match pattern names a domain, and one cannot spell every form Chromium takes for a name (several root dots, a port, user information), so the guard's test tells a name under a found domain. */
export const FENCE_FILTER_URLS: readonly string[] = SCHEMES.map((scheme) => `${scheme}://*/*`)

/** The cancelled main-frame loads a minute that are written down. */
export const FENCED_LOADS_LOGGED_PER_MINUTE = 5

/**
 * Why a request for a name under `record` is cancelled in a session that sends as `via`, or undefined when the session may send it. A domain found for the proxy is the
 * session's only when it goes through the SOCKS5 tunnel (the record's address is the proxy's now: a changed address forgets the record); one found for a tunnel integration
 * only when it goes through the tunnel integration, and the one that is active is the record's. Every session that is stopped or follows the computer is neither.
 */
export function foundRefusal (record: FoundDomain | undefined, via: SessionRoute, activePrincipal: string | undefined): FoundRefusal | undefined {
  if (record === undefined) return undefined
  if (record.state === 'off') return 'found-off'
  if (record.carrier.kind === 'socks5') return via === 'socks5' ? undefined : 'found-proxy'
  return via === 'integration' && activePrincipal === record.carrier.principal ? undefined : 'found-tunnel'
}

/** What the fence reads of the record of found domains; the record is not there before its subsystem has started, and then nothing is found. */
export interface FenceRecord {
  readonly list: () => readonly FoundDomain[]
  readonly foundFor: (host: string) => FoundDomain | undefined
}

export interface FoundDomainFenceOptions<Target extends object> {
  readonly found: () => FenceRecord | undefined
  readonly viaOf: (target: Target) => SessionRoute
  /** The principal of the tunnel integration that is active now. */
  readonly principal: () => string | undefined
  readonly ownerOf: (target: Target) => Pick<WebRequestOwner, 'onBeforeRequest'>
  /** Where the line for a cancelled main-frame load goes; main's log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
}

export interface FoundDomainFence<Target extends object> {
  /** Fences `target` from now on; a session already attached is left as it is. */
  readonly attach: (target: Target) => void
}

const WHY: Readonly<Record<FoundRefusal, string>> = {
  'found-proxy': 'the session is not on the proxy it was found for',
  'found-tunnel': 'the session is not on the tunnel integration it was found for',
  'found-off': 'it is switched off'
}

/**
 * The handler that cancels a request for a name under a found domain on each session attached to it, through that session's web-request owner. It runs on every request,
 * so it asks for nothing while no domain is found, and then reads the host once to find the record. A cancelled main-frame load is remembered for the sheet over the tab and
 * leaves one line in the log, naming the domain and why and no host, at most `FENCED_LOADS_LOGGED_PER_MINUTE` a minute.
 */
export function createFoundDomainFence<Target extends object> (options: FoundDomainFenceOptions<Target>): FoundDomainFence<Target> {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const cap = new MinuteCap({ ...options.clock, limit: FENCED_LOADS_LOGGED_PER_MINUTE, leftOut: (count) => { log(`[route] ${String(count)} more loads of names under found domains cancelled in the last minute`) } })
  const attached = new WeakSet<Target>()
  /** The record `url` falls under, when one is found and the request is for a page scheme. */
  const recordOf = (url: string): FoundDomain | undefined => {
    const record = options.found()
    if (record === undefined || record.list().length === 0) return undefined
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return undefined
    }
    return SCHEMES.includes(parsed.protocol.slice(0, -1)) ? record.foundFor(parsed.hostname) : undefined
  }
  const judge = (target: Target, url: string): { readonly record: FoundDomain, readonly refusal: FoundRefusal } | undefined => {
    const record = recordOf(url)
    const refusal = foundRefusal(record, options.viaOf(target), options.principal())
    return record === undefined || refusal === undefined ? undefined : { record, refusal }
  }

  return {
    attach (target) {
      if (attached.has(target)) return
      attached.add(target)
      options.ownerOf(target).onBeforeRequest(FENCE_ORDER, { urls: [...FENCE_FILTER_URLS] }, (url) => judge(target, url) !== undefined, (details, current) => {
        const judged = judge(target, details.url)
        if (judged === undefined) return current
        if (details.resourceType === 'mainFrame') {
          loadRefusals.note(details.webContentsId, details.url, judged.refusal)
          if (cap.admit()) log(`[route] a load of a name under ${judged.record.domain} was cancelled: ${WHY[judged.refusal]}`)
        }
        return { cancel: true }
      })
    }
  }
}
