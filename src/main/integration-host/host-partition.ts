// The name of the session a sealed host runs in. One host exists for each hosted declaration (origin and declaration id),
// so no two declarations of a site share storage, workers or a message channel; the site's bundle stays one per origin and
// is served read-only to each. A name is made here and recognised here, and only in these three exact forms, so no other
// session can be taken for a host by its prefix.
import { createHash } from 'node:crypto'
import { isPersistableOrigin } from '../../broker/policy/origin.js'
import { TEST_HOST_MARK, hostPrincipal, integrationPrincipal } from '../../broker/policy/principal.js'
import { TUNNEL_KINDS } from '../route/route-state.js'
import type { TunnelKind } from '../route/route-state.js'

/**
 * How many hex digits of a declaration's key the name of a session carries, a host's or a dashboard's: 128 bits, which no two declarations share in practice.
 * The name is a folder (`Partitions/<name>`), and Windows refuses a path of 260 characters unless the machine allows long ones.
 * The deepest file the engine makes below a session's folder is Cache Storage's index, 130 characters down, so with these 32
 * digits a profile folder of up to 70 characters keeps a host's Cache Storage working, where all 64 would allow only 40.
 */
const NAME_DIGITS = 32

const PERSISTENT_HOST = new RegExp(`^persist:integration-[0-9a-f]{${String(NAME_DIGITS)}}$`)
const SESSION_ONLY_HOST = new RegExp(`^integration-[0-9a-f]{${String(NAME_DIGITS)}}$`)
const ON_THE_FLY_HOST = new RegExp(`^integration-otf-[0-9a-f]{${String(NAME_DIGITS)}}$`)

/** Which integrations a host runs: one the person installed, one a site brings for itself alone, or a candidate an install is testing, which runs in the partition an installed one would (`./host-pool.ts`'s `HostSpec.kind`). */
export type HostKind = 'installed' | 'on-the-fly' | 'install-check'

/**
 * The key of one host: the SHA-256 of `<origin>#<declarationId>` as 64 hex digits, of which a session's name carries the first `NAME_DIGITS` (`partitionKey`); null when either is not valid.
 * `declarationId` is a declaration's id, or the id of the host that tests an update of it: that id and `TEST_HOST_MARK`, which no declaration's id holds, so the key of a test host is never the
 * key of a declaration's own host or of any other's.
 */
export function hostKey (origin: string, declarationId: string): string | null {
  return hostPrincipal(origin, declarationId) === null ? null : createHash('sha256').update(`${origin}#${declarationId}`).digest('hex')
}

/** Whether `declarationId` names the host of an update's test, not a declaration. */
const isTestHostId = (declarationId: string): boolean => declarationId.endsWith(TEST_HOST_MARK)

/**
 * The first digits of the key, which the name of a session carries; null when the origin or the id is not valid. A host instance on a tunnel's route
 * (`route`) has a session of its own, named by the declaration and the route: its storage is never the declaration's own host's, so what one stored
 * (the sync of a light client, a node's data) is not read by the other, and the key of a host with no route is the one it always was.
 */
export function partitionKey (origin: string, declarationId: string, route?: TunnelKind): string | null {
  if (route === undefined) return hostKey(origin, declarationId)?.slice(0, NAME_DIGITS) ?? null
  if (hostKey(origin, declarationId) === null) return null
  return createHash('sha256').update(`${origin}#${declarationId}#route:${route}`).digest('hex').slice(0, NAME_DIGITS)
}

/**
 * The partition of the declaration's host: persistent for an origin that may be remembered, in memory for one that may not
 * (a loopback or plain-http origin lives until the browser quits). Null when the origin or the id is not valid.
 */
export function hostPartition (origin: string, declarationId: string, route?: TunnelKind): string | null {
  const key = partitionKey(origin, declarationId, route)
  if (key === null) return null
  return isPersistableOrigin(origin) ? `persist:integration-${key}` : `integration-${key}`
}

/**
 * The partition of the host of an integration its site brought for itself: always in memory, whatever the origin, and apart from the
 * partition of an installed integration of the same declaration, so what one stored the other never reads. Null when the origin or the id is not valid.
 */
export function onTheFlyPartition (origin: string, declarationId: string): string | null {
  const key = integrationPrincipal(origin, declarationId) === null ? null : partitionKey(origin, declarationId)
  return key === null ? null : `integration-otf-${key}`
}

/** The partition a host of `kind` runs in; an on-the-fly host has no instance on a route, so `route` is read for the others only. Only an install check may be the test of an update (`declarationId` ending in `TEST_HOST_MARK`): for any other kind there is none. */
export function partitionOfKind (kind: HostKind, origin: string, declarationId: string, route?: TunnelKind): string | null {
  if (kind !== 'install-check' && isTestHostId(declarationId)) return null
  return kind === 'on-the-fly' ? onTheFlyPartition(origin, declarationId) : hostPartition(origin, declarationId, route)
}

/** Every partition a declaration's host of `kind` may have had, the one of its own and one for each route: what an end of the declaration clears. */
export function partitionsOfKind (kind: HostKind, origin: string, declarationId: string): readonly string[] {
  const routes: ReadonlyArray<TunnelKind | undefined> = kind === 'on-the-fly' ? [undefined] : [undefined, ...TUNNEL_KINDS]
  return routes.flatMap((route) => partitionOfKind(kind, origin, declarationId, route) ?? [])
}

/** Whether `name` is exactly the partition of a host, in any of the three forms. */
export function isHostPartition (name: string | undefined): boolean {
  return name !== undefined && (PERSISTENT_HOST.test(name) || SESSION_ONLY_HOST.test(name) || ON_THE_FLY_HOST.test(name))
}
