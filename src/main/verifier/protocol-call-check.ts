// Whether a `protocol-call` is the shape the verifier host may post: the host runs every untrusted parser this app has, so each field is checked
// by type and bound here, as a `gather-call` is, before main takes the call to the row of a scheme.

import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { SCHEME } from '../../protocols/protocol.js'
import { isRowHandle } from '../../protocols/scheme-claims.js'
import { PROTOCOL_FORMS, PROTOCOL_SCOPE_TOKEN, MAX_GATHER_MS, MAX_GATHER_PARTITION, MAX_GATHER_READ_BYTES, MAX_MOUNT_ID, MAX_ON_BEHALF_OF, MAX_PROTOCOL_OFFSET, MAX_PROTOCOL_QUERY, PROTOCOL_CANONICAL_NAME, PROTOCOL_PATH, PROTOCOL_QUERY, PROTOCOL_WRITTEN_NAME } from '../../protocols/verifier-host/protocol.js'
import { isCallRoute, isCount, isRecord, isShortString } from './host-message-guards.js'

/** The longest origin a call names: the longest a site principal may be (`code-partitions.ts`). */
const MAX_ORIGIN = 200
const PARTITION_KEY = /^[A-Za-z0-9_-]+$/
const MOUNT_ID = /^[\x21-\x7e]+$/
const PARTY = /^load of ([a-z][a-z0-9]{0,30}):\/\/[a-z0-9.-]{1,253}$/

function isProtocolCall (value: unknown, partition: string): boolean {
  if (!isRecord(value)) return false
  switch (value.fn) {
    case 'canonical': return typeof value['name'] === 'string' && PROTOCOL_WRITTEN_NAME.test(value['name'])
    case 'mount': return typeof value['name'] === 'string' && PROTOCOL_CANONICAL_NAME.test(value['name']) && value['partition'] === partition
    case 'read': {
      const { name, mountId, path, query, offset, length, form } = value
      return typeof name === 'string' && PROTOCOL_CANONICAL_NAME.test(name) && isShortString(mountId, MAX_MOUNT_ID) && MOUNT_ID.test(mountId) && typeof path === 'string' && PROTOCOL_PATH.test(path) &&
        typeof query === 'string' && query.length <= MAX_PROTOCOL_QUERY && PROTOCOL_QUERY.test(query) &&
        isCount(offset) && offset <= MAX_PROTOCOL_OFFSET && isCount(length) && length <= MAX_GATHER_READ_BYTES &&
        (form === undefined || (PROTOCOL_FORMS as readonly unknown[]).includes(form))
    }
    default: return false
  }
}

/** A call the host makes to the row of a scheme: a handle, the scheme, the load it serves, the space it is for, the tunnel the load is made in (none: directly), a time to answer in, and one call. */
export function isProtocolAsk (message: Record<string, unknown>): boolean {
  const { id, row, scheme, onBehalfOf, partition, deadlineMs, call, progress, scope, route, origin, unspaced } = message
  if (!isCount(id) || !isRowHandle(row) || typeof scheme !== 'string' || !SCHEME.test(scheme)) return false
  // The party names the very scheme the call is for, so one scheme's row is never credited with another's load.
  if (typeof onBehalfOf !== 'string' || onBehalfOf.length > MAX_ON_BEHALF_OF || PARTY.exec(onBehalfOf)?.[1] !== scheme) return false
  if (!isShortString(partition, MAX_GATHER_PARTITION) || !PARTITION_KEY.test(partition)) return false
  if (!isCount(deadlineMs) || deadlineMs < 1 || deadlineMs > MAX_GATHER_MS) return false
  // The origin a stamp is made from is a website's own, and only a mount's call carries it.
  if (origin !== undefined && (!isShortString(origin, MAX_ORIGIN) || isolationKeyFromUrl(origin) !== origin || !isRecord(call) || call['fn'] !== 'mount')) return false
  // A load with no profile space names no origin: `true` on a mount, never with an origin.
  if (unspaced !== undefined && (unspaced !== true || origin !== undefined || !isRecord(call) || call['fn'] !== 'mount')) return false
  if (scope !== undefined && (typeof scope !== 'string' || !PROTOCOL_SCOPE_TOKEN.test(scope))) return false
  // The tunnel the load is made in is one a website can have: a host names the route of its connection, so main asks the row's instance on it, and a value of no route is refused.
  if (!isCallRoute(route)) return false
  return (progress === undefined || progress === true) && isProtocolCall(call, partition)
}
