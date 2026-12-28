// What a `gather-call` may name of the page it is made for: the origin whose space the key stands for, checked as a `protocol-call`'s is (`protocol-call-check.ts`), since the host runs every untrusted
// parser this app has. Only a mount carries an origin. The tunnel the load is made in is on every call and is checked there, by `isCallRoute`.

import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { isShortString } from './host-message-guards.js'

/** The longest origin a call names: the longest a site principal may be (`code-partitions.ts`). */
const MAX_ORIGIN = 200

/** Whether the optional `origin` and `unspaced` of a `gather-call` whose call is `fn` are what the host may send: a website's own origin, on a mount alone. */
export function isGatherPage (fn: unknown, origin: unknown, unspaced?: unknown): boolean {
  // A load with no profile space names no origin: `true` on a mount, never with an origin.
  if (unspaced !== undefined && (unspaced !== true || origin !== undefined || fn !== 'mount')) return false
  if (origin === undefined) return true
  return fn === 'mount' && isShortString(origin, MAX_ORIGIN) && isolationKeyFromUrl(origin) === origin
}
