// What answers the requests of a child process (its script, its modules, every `fetch` it makes): the session its page loads
// from, so a child gets what the page would get and by the same way. Tied to Electron.

import { net, session as electronSession } from 'electron'
import type { Session } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { parsePattern } from '../../broker/policy/connect-patterns.js'
import { checkConnectSecure } from '../../broker/policy/connect-secure.js'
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
}

/** Cookies go to the child's own origin alone, and not when the request asks for none. */
function credentialsFor (request: Request, origin: string): 'include' | 'omit' {
  return new URL(request.url).origin === origin && request.credentials !== 'omit' ? 'include' : 'omit'
}

/**
 * `request` made in `target`, which a tunnel's front may carry. `Session.fetch` cannot sign in to a front, so it is made with
 * `net.request`; what a child sends is read whole first, as `Session.fetch` does. A redirect goes back to the child, which
 * asks for the new address here again, so it is judged like any other.
 */
async function inSession (target: Session, origin: string, request: Request): Promise<Response> {
  const send = createRequestFetch({ net, session: target, answer: answerRouteChallenge, credentials: credentialsFor(request, origin) })
  const body = request.body === null ? undefined : await request.arrayBuffer()
  return await send(request.url, { method: request.method, headers: request.headers, redirect: 'manual', cache: request.cache, signal: request.signal, ...(body === undefined ? {} : { body }) })
}

/** Whether a grant of `origin` names the host of `url`, so its page may connect there: `http` only under `tcp.connect`. A `*` grant names no host. */
async function namesHost (broker: Broker, origin: string, url: URL): Promise<boolean> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  const capabilities = url.protocol === 'https:' ? ['tcp.connect', 'https.connect'] : ['tcp.connect']
  const grants = await broker.app.grants(origin)
  const named = grants.filter((grant) => capabilities.includes(grant.capability))
    .flatMap((grant) => grant.patterns)
    .filter((pattern) => parsePattern(pattern)?.host !== '*')
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  return checkConnectSecure(named, url.hostname.replace(/^\[|\]$/g, ''), port).allowed
}

/**
 * The answers for the children of the page of `origin` that leaves by `way`.
 *
 * A child is not held to CORS here, so a third party is reached only under the site's own grants, with no cookies. A served
 * app's partition does that itself. Any other page's child reaches a host a grant names by the page's own way, and every
 * other host through the check a served app's requests pass.
 */
export function childRequestsFor (origin: string, way: PageWay, broker: Broker, routes: ChildRoutes): AnswerChild {
  if (way === 'unknown') throw new Error('nothing says how this page leaves, so no child is started for it')
  const served = isOriginServedFromCacheSync(origin)
  if (way === 'own' && served) return async (request) => await electronSession.fromPartition(partitionFor(origin)).fetch(request)
  const reach = reachOnlyHandlerFor(broker, origin, way === 'own' ? undefined : way)
  const target = (): Session => way === 'own' ? electronSession.defaultSession : routes.profileSession(way, origin)
  return async (request) => {
    const url = new URL(request.url)
    if (url.origin !== origin) {
      return !served && await namesHost(broker, origin, url) ? await inSession(target(), origin, request) : await reach(request)
    }
    if (!served) return await inSession(target(), origin, request)
    const own = servingHandlerFor(origin)
    if (own === undefined) throw new Error('this website is no longer served')
    return await own(request)
  }
}
