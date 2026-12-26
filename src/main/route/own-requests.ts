// Orivon's own requests (self-update, telemetry, bug reports, omnibox suggestions, an app's manifest, the loader's
// bundle): while the whole browser is on the tunnel each goes through it or does not happen. `net.fetch` and the global
// `fetch` cannot sign in to the tunnel's front, so a request of this kind is made with `net.request` in the default
// session, answering the front's challenge itself. For a website the person set to off it goes out on the system's proxy
// instead, as that website does. Main supplies the pieces once; with the browser-wide setting off, or before they are
// supplied, the caller's own `fetch` is used as it always was.

import type { FoundDomain } from '../../protocols/found-domains.js'
import type { RouteEndpoint } from '../../protocols/local-node/protocol.js'
import { FOUND_NAME_REFUSED, foundRecordOf } from './found-names.js'
import type { TunnelKind } from './route-state.js'

export type OwnFetch = (url: string, init?: RequestInit) => Promise<Response>

export interface OwnRequests {
  /** Whether the whole browser is on the tunnel now. */
  readonly everywhere: () => boolean
  /** Whether the traffic of the website or app at `origin` goes through the tunnel. */
  readonly isRouted: (origin: string) => boolean
  /** A request made in the default session, which then is the tunnel's, answering its front. */
  readonly tunnel: OwnFetch
  /** An ordinary request made again, in the same session, when the system's proxy answered it by asking for a sign-in: this one can give it. */
  readonly signingIn?: OwnFetch
  /** A request made in a session that follows the system's proxy, for an origin set to off. */
  readonly direct: OwnFetch
  /**
   * What reads a name the name front carries: `carries` says whether the router puts a URL's host on the integration path, and `signedIn` is a request in the
   * default session that answers the name front's sign-in itself. Absent before routes run.
   */
  readonly names?: { readonly carries: (url: string) => boolean, readonly signedIn: OwnFetch }
  /** That session, for a caller that makes its own requests with `net.request`. */
  readonly directSession: () => object
  /**
   * Whether the website at `origin` has a tunnel of its own, so that a request about it is made in that tunnel's profile session
   * (`siteSession`) whatever the browser-wide setting says, and the far end of that tunnel resolves its name.
   */
  readonly siteTunnelled?: (origin: string) => boolean
  /**
   * The session a request about the website at `origin` is made in when the website has a tunnel of its own, whatever the
   * browser-wide setting says: that tunnel's profile session, which signs in to its front. Undefined for any other origin, whose
   * request is the caller's own or the default tunnel's. Rejects when the website is routed and its route cannot be had, and the
   * request is then not made.
   */
  readonly siteSession?: (origin: string) => Promise<object | undefined>
  /** `siteSession` as a `fetch`, for a caller that makes its request with one. */
  readonly through?: (origin: string) => Promise<OwnFetch | undefined>
  /** A `fetch` made in the profile session of `kind`, which signs in to its front: for a request made on behalf of a tab with a tunnel choice that is about no origin. */
  readonly profileFetch?: (kind: TunnelKind) => OwnFetch
  /**
   * Where a local node's traffic leaves while the whole browser is on the tunnel: the tunnel's SOCKS5 address and the sign-in for the
   * node named `key`, starting the tunnel if need be. Rejects, in words, when the tunnel cannot carry it. Absent before routes run.
   */
  readonly nodeEndpoint?: (key: string) => Promise<RouteEndpoint>
  /** Called when an address `nodeEndpoint` handed out is no longer the tunnel's (its process restarted on another port, or stopped). Returns the unsubscribe. */
  readonly onNodeRouteMoved?: (listener: () => void) => () => void
  /** The record of the found domain `host` is a name under, or undefined. Absent, none is found. */
  readonly foundFor?: (host: string) => FoundDomain | undefined
  /**
   * Whether a request through the tunnel that carries a request about `origin` (the default tunnel for none) is carried by the
   * carrier of `record`, the one way out that looks up a name under a found domain. `tunnel`, when given, is the tunnel of a request made for a tab with
   * a tunnel choice, which is not the one `origin` is on. Absent, no tunnel is taken to be.
   */
  readonly carries?: (origin: string | undefined, record: FoundDomain, tunnel?: TunnelKind) => boolean
  /** Resolves when every session follows the browser-wide setting as it stands now. */
  readonly settled?: () => Promise<void>
  /** How long a request waits for that before it is refused; for a test. */
  readonly settleMs?: number
}

let source: OwnRequests | undefined
const SETTLE_MS = 15_000

/**
 * Waits for the sessions to follow the browser-wide setting, in either direction, and refuses when they do not within a bounded
 * time: a request made while the default session is still direct (switching on) or still on the tunnel's front (switching off)
 * would leave the wrong way.
 */
async function sessionsFollowSetting (current: OwnRequests): Promise<void> {
  if (current.settled === undefined) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the tunnel setting is still being applied')) }, current.settleMs ?? SETTLE_MS) })
  try {
    await Promise.race([current.settled(), late])
  } finally {
    clearTimeout(timer)
  }
}

const movedListeners = new Set<() => void>()
let stopWatchingMoves: (() => void) | undefined

/** Called once at start by whoever owns the routes. */
export function setOwnRequests (next: OwnRequests | undefined): void {
  source = next
  stopWatchingMoves?.()
  stopWatchingMoves = next?.onNodeRouteMoved?.(() => { for (const listener of [...movedListeners]) listener() })
}

/** For a caller that decides how to leave itself: resolves once every session follows the browser-wide setting as it stands, and rejects when that takes too long. Nothing to wait for before routes run. */
export async function ownRequestsSettled (): Promise<void> {
  if (source !== undefined) await sessionsFollowSetting(source)
}

/** Whether Orivon's own requests must go through the tunnel now. */
export function ownRequestsTunnelled (): boolean {
  return source?.everywhere() === true
}

/** Where the local node `key` reaches the network while the whole browser is on the tunnel; rejects when it cannot, and when no routes run. */
export async function ownNodeEndpoint (key: string): Promise<RouteEndpoint> {
  if (source?.nodeEndpoint === undefined) throw new Error('the tunnel is not available yet')
  return await source.nodeEndpoint(key)
}

/** A listener for the moment the tunnel's address a node was given stops being right; it hears nothing until routes run. */
export function onOwnNodeRouteMoved (listener: () => void): () => void {
  movedListeners.add(listener)
  return () => { movedListeners.delete(listener) }
}

/**
 * How a request of Orivon's own about `origin` (a website or app, if any) leaves now: `ordinary` while the browser-wide setting is
 * off, `tunnel` through the default session (the tunnel's), `direct` through a session on the system's proxy for an origin
 * set to off.
 */
export function ownRouteFor (origin?: string): 'ordinary' | 'tunnel' | 'direct' {
  const current = source
  // A website with a tunnel of its own is asked about in that tunnel, with the browser-wide setting off too: its name is resolved at the far end.
  if (current !== undefined && origin !== undefined && current.siteTunnelled?.(origin) === true) return 'tunnel'
  if (current === undefined || !current.everywhere()) return 'ordinary'
  return origin !== undefined && !current.isRouted(origin) ? 'direct' : 'tunnel'
}

/** The session a `direct` request is made in, or undefined while the browser-wide setting is off. */
export function ownDirectSession (): object | undefined {
  return source?.everywhere() === true ? source.directSession() : undefined
}

/** The session a request of Orivon's own about the website at `origin` is made in, if the website has a tunnel of its own: whatever the browser-wide setting says, so that it never leaves through the default tunnel when it picked another. */
export async function ownSiteSession (origin: string): Promise<object | undefined> {
  return await source?.siteSession?.(origin)
}

/**
 * The session an `ownFetch` about the website at `origin` leaves in, once the sessions follow the browser-wide setting: its tunnel's profile session, or the one on the system's proxy
 * for an origin set to off while the whole browser is on the tunnel; undefined for every other request, which is made in the default session (the tunnel's while it is on).
 * Rejects as `ownFetch` does when the website's route cannot be had.
 */
export async function ownSessionFor (origin: string): Promise<object | undefined> {
  await ownRequestsSettled()
  return (await ownSiteSession(origin)) ?? (ownRouteFor(origin) === 'direct' ? ownDirectSession() : undefined)
}

/** The record of the found domain the host of `url` is a name under: read as the routes read it, and as the browser holds it before they run. */
function foundUnder (current: OwnRequests | undefined, url: string): FoundDomain | undefined {
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return undefined
  }
  return current === undefined ? foundRecordOf(host) : current.foundFor?.(host)
}

/** Runs `send` unless the request is for a name under a found domain, which no way out but that domain's carrier looks up. */
async function refusingFound (record: FoundDomain | undefined, send: () => Promise<Response>): Promise<Response> {
  if (record !== undefined) throw new Error(FOUND_NAME_REFUSED)
  return await send()
}

/** Runs `send` through a tunnel, which looks up a name under a found domain only when it is that domain's carrier, and the domain is on. */
async function carryingFound (record: FoundDomain | undefined, current: OwnRequests, origin: string | undefined, send: () => Promise<Response>, tunnel?: TunnelKind): Promise<Response> {
  if (record !== undefined && (record.state === 'off' || current.carries?.(origin, record, tunnel) !== true)) throw new Error(FOUND_NAME_REFUSED)
  return await send()
}

/** How `net.fetch` fails at a proxy that asks for a sign-in: it raises no `login` event for a request of main's, so nobody could answer. */
const PROXY_ASKED = /\bERR_(PROXY_AUTH_REQUESTED|TUNNEL_CONNECTION_FAILED)\b/
const PROXY_ASKED_STATUS = 407

/** `ordinary`, made again by a request that can sign in when the system's proxy refused it for want of that. The answer is then kept by the session, so the next one passes the first time. */
export function signingInToProxies (ordinary: OwnFetch): OwnFetch {
  return async (url, init) => {
    try {
      const response = await ordinary(url, init)
      if (response.status !== PROXY_ASKED_STATUS || source?.signingIn === undefined) return response
      response.body?.cancel().catch(() => {})
    } catch (error) {
      if (source?.signingIn === undefined || !(error instanceof Error && PROXY_ASKED.test(error.message)) || init?.signal?.aborted === true) throw error
    }
    return await source.signingIn(url, init)
  }
}

/** Whether the website at `origin` has a tunnel entry of its own, so what is asked about it must go through it. */
export function hasSiteTunnel (origin: string): boolean {
  return source?.siteTunnelled?.(origin) === true
}

/**
 * `plain`, except for a URL whose host the router puts on the integration path, which is asked for with a request that signs in to the name front. `net.fetch` and
 * `Session.fetch` raise no `login` event for the application, so a default session whose script sends the name to the front would end `plain` at the front's 407,
 * unless some page of that session had signed in to the front first and left its credentials in the session's cache.
 */
export function fetchSigningInToNames (plain: OwnFetch): OwnFetch {
  return async (url, init) => {
    const names = source?.names
    return await (names?.carries(url) === true ? names.signedIn : plain)(url, init)
  }
}

/**
 * `ordinary`, unless the whole browser is on the tunnel, when the request goes through it. `origin` is the website or app
 * the request is about, if any: one the person set to off is asked for directly, and a website with a tunnel of its own is asked
 * about through that tunnel's profile whatever the browser-wide setting says, since the request would otherwise show the
 * person's address (or another tunnel's exit) to a site they only open through that tunnel. A name under a found domain is refused unless
 * the request leaves through that domain's carrier and the domain is on: no other way out looks the name up where it is held.
 */
export function ownFetch (sent: OwnFetch, origin?: string): OwnFetch {
  const ordinary = signingInToProxies(sent)
  return async (url, init) => {
    if (source !== undefined) await sessionsFollowSetting(source)
    const current = source
    const record = foundUnder(current, url)
    if (current === undefined) return await refusingFound(record, async () => await ordinary(url, init))
    // A website with a tunnel of its own is asked about in that tunnel, whichever tunnel the browser-wide setting names.
    const routed = origin === undefined ? undefined : await current.through?.(origin)
    if (routed !== undefined) return await carryingFound(record, current, origin, async () => await routed(url, init))
    if (!current.everywhere()) return await refusingFound(record, async () => await ordinary(url, init))
    if (origin !== undefined && !current.isRouted(origin)) return await refusingFound(record, async () => await current.direct(url, init))
    return await carryingFound(record, current, origin, async () => await current.tunnel(url, init))
  }
}

/**
 * `ownFetch` for a request that must say nothing about who is asking: no cookie is sent or stored, and no cache is used.
 * For what Orivon sends for itself to a service the person may also be signed in to.
 */
export function anonymousFetch (sent: OwnFetch): OwnFetch {
  const send = ownFetch(sent)
  return async (url, init) => await send(url, { ...init, credentials: 'omit', cache: 'no-store' })
}

/**
 * A `fetch` for a request made on behalf of a tab with a tunnel choice, with no page to ask about (the address bar's suggestions as
 * the person types): it is made in that tunnel's profile session, whatever the browser-wide setting says, and it fails, it is
 * never made directly, when that session cannot be had. A `direct` choice, or none, is `ownFetch`'s own.
 */
export function ownFetchForTab (ordinary: OwnFetch, choice: TunnelKind | undefined): OwnFetch {
  if (choice === undefined) return ownFetch(ordinary)
  return async (url, init) => {
    if (source !== undefined) await sessionsFollowSetting(source)
    const current = source
    if (current?.profileFetch === undefined) throw new Error('the tunnel is not available, so this is not asked')
    const profileFetch = current.profileFetch
    return await carryingFound(foundUnder(current, url), current, undefined, async () => await profileFetch(choice)(url, init), choice)
  }
}
