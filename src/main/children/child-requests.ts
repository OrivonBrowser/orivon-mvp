// What answers the requests of a child process (its script, its modules, every `fetch` it makes): the session its page loads
// from, so a child gets what the page would get and by the same way. Tied to Electron.

import { net, session as electronSession } from 'electron'
import type { Session } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import { servingHandlerFor } from '../../loader/electron/app-partitions.js'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import { isOriginServedFromCacheSync, reachOnlyHandlerFor } from '../../loader/electron/serve.js'
import { answerRouteChallenge } from '../route/lookup-session.js'
import type { PageWay, TunnelKind } from '../route/route-state.js'

/** A child's request, answered. */
export type AnswerChild = (request: Request) => Promise<Response>

/** Where a page of a website runs that goes through a tunnel, and whether one follows the browser onto it. */
export interface ChildRoutes {
  /** The session of the profile of `tunnel` the website at `origin` runs in, held until it leaves by that tunnel. */
  readonly profileSession: (tunnel: TunnelKind, origin: string) => Session
  /** Whether the traffic of `origin` is routed with no profile: the default session is then on the browser's tunnel. */
  readonly isRouted: (origin: string) => boolean
}

/** Whether a page would send its cookies with the request: to its own origin, or for a request that names no other as its maker. */
function withCookies (request: Request): boolean {
  const maker = request.headers.get('origin')
  return maker === null || maker === new URL(request.url).origin
}

/**
 * `request` made in `target`, which a tunnel's front carries. `Session.fetch` cannot sign in to a front, so it is made with
 * `net.request`; what a child sends is read whole first, as `Session.fetch` does.
 */
async function throughFront (target: Session, request: Request): Promise<Response> {
  const send = createRequestFetch({ net, session: target, answer: answerRouteChallenge, credentials: withCookies(request) ? 'include' : 'omit' })
  const body = request.body === null ? undefined : await request.arrayBuffer()
  return await send(request.url, { method: request.method, headers: request.headers, redirect: request.redirect, cache: request.cache, signal: request.signal, ...(body === undefined ? {} : { body }) })
}

/**
 * The answers for the children of the page of `origin` that leaves by `way`.
 *
 * An app the shell serves has a partition whose handler gates a third party by the app's own grants; the default session has no
 * such handler, so a request sent there would reach any host. A page in a tunnel's profile gets the same two answers, the site's
 * own files and the granted third party, with the tunnel as the way out.
 */
export function childRequestsFor (origin: string, way: PageWay, broker: Broker, routes: ChildRoutes): AnswerChild {
  if (way === 'unknown') throw new Error('nothing says how this page leaves, so no child is started for it')
  const served = isOriginServedFromCacheSync(origin)
  if (way === 'own') {
    if (served) return async (request) => await electronSession.fromPartition(partitionFor(origin)).fetch(request)
    return async (request) => routes.isRouted(origin) ? await throughFront(electronSession.defaultSession, request) : await electronSession.defaultSession.fetch(request)
  }
  if (!served) return async (request) => await throughFront(routes.profileSession(way, origin), request)
  const reach = reachOnlyHandlerFor(broker, origin, way)
  return async (request) => {
    if (new URL(request.url).origin !== origin) return await reach(request)
    const own = servingHandlerFor(origin)
    if (own === undefined) throw new Error('this website is no longer served')
    return await own(request)
  }
}
