// What a `gather-call` may name of the page it is made for: the origin whose space the key stands for and the tunnel its profile uses, checked as a `protocol-call`'s are (`protocol-call-check.ts`), since
// the host runs every untrusted parser this app has. Only a mount carries either.

import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { TUNNEL_KINDS } from '../route/route-state.js'
import { isShortString } from './host-message-guards.js'

/** The longest origin a call names: the longest a site principal may be (`code-partitions.ts`). */
const MAX_ORIGIN = 200

/** Whether the optional `origin`, `route` and `unspaced` of a `gather-call` whose call is `fn` are what the host may send: a website's own origin and a tunnel the browser has, on a mount alone. */
export function isGatherPage (fn: unknown, origin: unknown, route: unknown, unspaced?: unknown): boolean {
  // A load with no profile space names no origin: `true` on a mount, never with an origin.
  if (unspaced !== undefined && (unspaced !== true || origin !== undefined || fn !== 'mount')) return false
  if (origin === undefined && route === undefined) return true
  if (fn !== 'mount') return false
  if (origin !== undefined && (!isShortString(origin, MAX_ORIGIN) || isolationKeyFromUrl(origin) !== origin)) return false
  return route === undefined || (typeof route === 'string' && (TUNNEL_KINDS as readonly string[]).includes(route))
}
