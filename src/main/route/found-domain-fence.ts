// What keeps a name under a found domain (`../../protocols/found-domains.ts`) to the sessions that go through its carrier: the person's own SOCKS5 proxy, or the tunnel
// integration the domain was found for. Any other session would look the name up on its own route, which tells a resolver that does not hold it what the person is
// about to open, or sends the tab to whatever such a resolver answers; so the request is cancelled before anything is resolved. A domain switched off is refused on every
// route, its carrier's included. A way out that has no session, an app's reach and the route the broker hands its names to, asks the same judgement of the route the app
// leaves by (`createFoundNameJudge`). Pure: no `electron`, the sessions and the record are handed in.

import { createCancelLog } from '../diagnostics/cancel-log.js'
import { MinuteCap } from '../diagnostics/minute-cap.js'
import type { MinuteCapOptions } from '../diagnostics/minute-cap.js'
import type { FoundDomain } from '../../protocols/found-domains.js'
import type { BeforeRequestHandler, WebRequestOwner } from '../sessions/web-request-owner.js'
import { loadRefusals } from './load-refusals.js'
import type { FoundRefusal } from './load-refusals.js'
import type { TunnelKind } from './route-state.js'

/** How a session sends: the tunnel of the front it is pointed at, `held` when it is stopped, undefined when it follows the system (`RouteController.tunnelOf`). */
export type SessionRoute = TunnelKind | 'held' | undefined

/** Where the fence runs among a session's `onBeforeRequest` handlers: after the main-frame guard (-2) and the hold on a session not yet pointed (-1), so a session coming up through the carrier is judged by the tunnel it ends up on, and ahead of the guard for names the verifier serves (-0.5, `VERIFIER_NAME_GUARD_ORDER`) and the hold on a name on the integration path (0): a domain switched off is on the integration path, and each of them would refuse its name in words of its own. */
export const FENCE_ORDER = -0.75

/** Times the fence waits for a change of a session's proxy to end before it judges a name without knowing the session's route. */
const MOST_WAITS = 3

/** The schemes a page reaches a host over. */
const SCHEMES = ['http', 'https', 'ws', 'wss']

/** Every scheme a page reaches a host over, for any host: no match pattern names a domain, and one cannot spell every form Chromium takes for a name (several root dots, a port, user information), so the guard's test tells a name under a found domain. */
export const FENCE_FILTER_URLS: readonly string[] = SCHEMES.map((scheme) => `${scheme}://*/*`)

/** The cancelled main-frame loads a minute that are written down. */
export const FENCED_LOADS_LOGGED_PER_MINUTE = 5

/**
 * Why a request for a name under `record` is cancelled in a session that sends as `via`, or undefined when the session may send it. A domain found for the proxy is the
 * session's only when it goes through the SOCKS5 tunnel (the record's address is the proxy's now: a changed address forgets the record); one found for a tunnel integration
 * only when it goes through the tunnel that integration supplies (`supplier`, the integration of the session's tunnel). Every session that is stopped or follows the computer is neither.
 */
export function foundRefusal (record: FoundDomain | undefined, via: SessionRoute, supplier: string | undefined): FoundRefusal | undefined {
  if (record === undefined) return undefined
  if (record.state === 'off') return 'found-off'
  if (record.carrier.kind === 'socks5') return via === 'socks5' ? undefined : 'found-proxy'
  return via !== undefined && via !== 'held' && via !== 'socks5' && supplier === record.carrier.principal ? undefined : 'found-tunnel'
}

/** Whether a session on the tunnel `via` carries a name under `record`, with the integration that supplies that tunnel. */
export function foundCarried (record: FoundDomain, via: SessionRoute, supplierOf: (via: TunnelKind) => string | undefined): boolean {
  return foundRefusal(record, via, via === undefined || via === 'held' ? undefined : supplierOf(via)) === undefined
}

/** What the fence reads of the record of found domains; the record is not there before its subsystem has started, and then nothing is found. */
export interface FenceRecord {
  readonly list: () => readonly FoundDomain[]
  readonly foundFor: (host: string) => FoundDomain | undefined
}

/** What the judge reads: the record, the route of a session and the changes of its proxy. */
export interface FoundDomainJudgeOptions<Target extends object> {
  readonly found: () => FenceRecord | undefined
  readonly viaOf: (target: Target) => SessionRoute
  /** The integration that supplies the tunnel `via`, read at each use. */
  readonly principal: (via: TunnelKind) => string | undefined
  /** Whether what `viaOf` says of the session may not be what it has: a change of its proxy is under way, or the last one outlasted the wait for it (`proxySetInFlight`, `proxySetOverran`). Nothing changes when left out. */
  readonly changing?: (target: Target) => boolean
  /** Resolves when no change of the session's proxy is under way, and rejects when one still is after the time allowed (`proxySettled`). Nothing to wait for when left out. */
  readonly settled?: (target: Target) => Promise<void>
  /** Where the line for a cancelled main-frame load goes; main's log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
}

export interface FoundDomainFenceOptions<Target extends object> extends FoundDomainJudgeOptions<Target> {
  readonly ownerOf: (target: Target) => Pick<WebRequestOwner, 'onBeforeRequest'>
}

/** What the judge asks of a request: the address, what it is for, and the web contents it is made for, which a cancelled main-frame load is remembered under. */
export interface FoundRequest {
  readonly url: string
  readonly resourceType: string
  readonly webContentsId?: number | undefined
}

export interface FoundDomainJudge<Target extends object> {
  /** Whether a request for `url` may be refused in `target`, for the owner's test of which requests to run the judge on: no request is made, and nothing is noted. */
  readonly mayRefuse: (target: Target, url: string) => boolean
  /** Whether `request` is cancelled in `target`: its name is under a found domain `target` does not carry. A cancelled main-frame load is noted and logged. A session whose proxy is changing is judged once the change ends. */
  readonly refuses: (target: Target, request: FoundRequest) => boolean | Promise<boolean>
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

/** What `createFoundNameJudge` reads: the record, the tunnel an origin's route goes through, and the tunnel integration that is active now. */
export interface FoundNameJudgeOptions {
  readonly found: () => FenceRecord | undefined
  /** The tunnel the route of `key` goes through now for a page that leaves by `way`, or undefined when it has none (`RouteHub.socketKindOf`, read for the app a call is made for). */
  readonly kindOf: (key: string, way?: string) => TunnelKind | undefined
  /** The integration that supplies the tunnel `via`, read at each use. */
  readonly principal: (via: TunnelKind) => string | undefined
  /** Where the line for a refused name goes; main's log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
}

/** What decides, for a way out of an app that has no session, whether a name is refused: one line in the log for each refusal, naming the domain and why and no host, at most `FENCED_LOADS_LOGGED_PER_MINUTE` a minute. */
export interface FoundNameJudge {
  /** Whether `host` is refused for the route of `key`, for a page that leaves by `way` when one asks. */
  readonly refuses: (key: string, host: string, way?: string) => boolean
}

const ROUTE_WHY: Readonly<Record<FoundRefusal, string>> = {
  'found-proxy': 'its route is not the proxy the domain was found for',
  'found-tunnel': 'its route is not the tunnel integration the domain was found for',
  'found-off': 'the domain is switched off'
}

/**
 * The judgement of `foundRefusal` for the ways out of an app that are not a session's requests: its third-party reach and the route the broker hands its names to. A name under a
 * found domain is looked up by the carrier alone, so it is refused unless the route `key` leaves by now is that carrier (an app on no route is none), and on every route while the
 * domain is switched off. It asks nothing while no domain is found. The route and the integration of its tunnel are read at every call, so a change is followed at once.
 */
export function createFoundNameJudge (options: FoundNameJudgeOptions): FoundNameJudge {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const cap = new MinuteCap({ ...options.clock, limit: FENCED_LOADS_LOGGED_PER_MINUTE, leftOut: (count) => { log(`[route] ${String(count)} more requests of apps for names under found domains were refused in the last minute`) } })
  const refusalOf = (key: string, host: string, way: string | undefined): { readonly record: FoundDomain, readonly refusal: FoundRefusal } | undefined => {
    const record = options.found()
    if (record === undefined || record.list().length === 0) return undefined
    const found = record.foundFor(host)
    const via = options.kindOf(key, way)
    const refusal = foundRefusal(found, via, via === undefined ? undefined : options.principal(via))
    return found === undefined || refusal === undefined ? undefined : { record: found, refusal }
  }
  return {
    refuses: (key, host, way) => {
      const refused = refusalOf(key, host, way)
      if (refused === undefined) return false
      if (cap.admit()) log(`[route] an app's request for a name under ${refused.record.domain} was refused: ${ROUTE_WHY[refused.refusal]}`)
      return true
    }
  }
}

/**
 * What decides, for a session, whether a request for a name under a found domain is cancelled: the same judgement for every session, whoever runs it. It runs on every request,
 * so it asks for nothing while no domain is found, and then reads the host once to find the record. A session whose proxy is being changed is not judged by the route the
 * controller last recorded for it, which may be the one it is leaving: the request waits, bounded, for the change to end, as the guard for names the verifier serves does, and a
 * route that cannot be told is no carrier's. A cancelled main-frame load is remembered for the sheet over the tab and leaves one line in the log, naming the domain and why and
 * no host, at most `FENCED_LOADS_LOGGED_PER_MINUTE` a minute.
 */
export function createFoundDomainJudge<Target extends object> (options: FoundDomainJudgeOptions<Target>): FoundDomainJudge<Target> {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const changing = options.changing ?? (() => false)
  const settled = options.settled ?? (async () => {})
  const cap = new MinuteCap({ ...options.clock, limit: FENCED_LOADS_LOGGED_PER_MINUTE, leftOut: (count) => { log(`[route] ${String(count)} more loads of names under found domains cancelled in the last minute`) } })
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
  /** Why `record` is refused in `target` by the route the controller records for it: right only while the session's proxy is not changing. */
  const refusalNow = (target: Target, record: FoundDomain): FoundRefusal | undefined => {
    const via = options.viaOf(target)
    return foundRefusal(record, via, via === undefined || via === 'held' ? undefined : options.principal(via))
  }
  /** The same once the session's proxy has stopped changing; a session whose route is still not known when the waits are over, or whose wait ran out, is on no carrier. */
  const refusalAfterChange = async (target: Target, record: FoundDomain): Promise<FoundRefusal | undefined> => {
    for (let waits = 0; waits < MOST_WAITS && changing(target); waits += 1) {
      try {
        await settled(target)
      } catch {
        break
      }
    }
    return changing(target) ? foundRefusal(record, undefined, undefined) : refusalNow(target, record)
  }
  const cancelled = (request: FoundRequest, record: FoundDomain, refusal: FoundRefusal): true => {
    if (request.resourceType === 'mainFrame') {
      loadRefusals.note(request.webContentsId, request.url, refusal)
      if (cap.admit()) log(`[route] a load of a name under ${record.domain} was cancelled: ${WHY[refusal]}`)
    }
    return true
  }

  return {
    mayRefuse: (target, url) => {
      const record = recordOf(url)
      return record !== undefined && (changing(target) || refusalNow(target, record) !== undefined)
    },
    refuses: (target, request) => {
      const record = recordOf(request.url)
      if (record === undefined) return false
      if (record.state === 'off' || !changing(target)) {
        const refusal = refusalNow(target, record)
        return refusal !== undefined && cancelled(request, record, refusal)
      }
      return refusalAfterChange(target, record).then((refusal) => refusal !== undefined && cancelled(request, record, refusal))
    }
  }
}

/** The handler that cancels a request for a name under a found domain on each session attached to it, through that session's web-request owner (`createFoundDomainJudge` decides). */
export function createFoundDomainFence<Target extends object> (options: FoundDomainFenceOptions<Target>): FoundDomainFence<Target> {
  const judge = createFoundDomainJudge(options)
  const failed = createCancelLog('[route] a request under a found domain could not be judged, so it was cancelled')
  const attached = new WeakSet<Target>()

  return {
    attach (target) {
      if (attached.has(target)) return
      attached.add(target)
      options.ownerOf(target).onBeforeRequest(FENCE_ORDER, { urls: [...FENCE_FILTER_URLS] }, (url) => judge.mayRefuse(target, url), (details, current) => {
        // The composer takes a failing handler for "no opinion", which is a pass: a fence that cannot tell cancels.
        const cannotTell = (error: unknown): { cancel: true } => {
          failed(error)
          return { cancel: true }
        }
        try {
          const refused = judge.refuses(target, details)
          if (typeof refused === 'boolean') return refused ? { cancel: true } : current
          return refused.then((cancel) => cancel ? { cancel: true } : current, cannotTell)
        } catch (error) {
          return cannotTell(error)
        }
      })
    }
  }
}
