// The name of the session a sealed host runs in. One host exists for each hosted declaration (origin and declaration id),
// so no two declarations of a site share storage, workers or a message channel; the site's bundle stays one per origin and
// is served read-only to each. A name is made here and recognised here, and only in these three exact forms, so no other
// session can be taken for a host by its prefix.
import { createHash } from 'node:crypto'
import { isPersistableOrigin } from '../../broker/policy/origin.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'

const PERSISTENT_HOST = /^persist:integration-[0-9a-f]{64}$/
const SESSION_ONLY_HOST = /^integration-[0-9a-f]{64}$/
const ON_THE_FLY_HOST = /^integration-otf-[0-9a-f]{64}$/

/** Which integrations a host runs: one the person installed, one a site brings for itself alone, or a candidate an install is testing, which runs in the partition an installed one would (`./host-pool.ts`'s `HostSpec.kind`). */
export type HostKind = 'installed' | 'on-the-fly' | 'install-check'

/** The 64 hex digits that name one declaration's host: the SHA-256 of `<origin>#<declarationId>`; null when either is not valid. */
export function hostKey (origin: string, declarationId: string): string | null {
  return integrationPrincipal(origin, declarationId) === null ? null : createHash('sha256').update(`${origin}#${declarationId}`).digest('hex')
}

/**
 * The partition of the declaration's host: persistent for an origin that may be remembered, in memory for one that may not
 * (a loopback or plain-http origin lives until the browser quits). Null when the origin or the id is not valid.
 */
export function hostPartition (origin: string, declarationId: string): string | null {
  const key = hostKey(origin, declarationId)
  if (key === null) return null
  return isPersistableOrigin(origin) ? `persist:integration-${key}` : `integration-${key}`
}

/**
 * The partition of the host of an integration its site brought for itself: always in memory, whatever the origin, and apart from the
 * partition of an installed integration of the same declaration, so what one stored the other never reads. Null when the origin or the id is not valid.
 */
export function onTheFlyPartition (origin: string, declarationId: string): string | null {
  const key = hostKey(origin, declarationId)
  return key === null ? null : `integration-otf-${key}`
}

/** The partition a host of `kind` runs in. */
export function partitionOfKind (kind: HostKind, origin: string, declarationId: string): string | null {
  return kind === 'on-the-fly' ? onTheFlyPartition(origin, declarationId) : hostPartition(origin, declarationId)
}

/** Whether `name` is exactly the partition of a host, in any of the three forms. */
export function isHostPartition (name: string | undefined): boolean {
  return name !== undefined && (PERSISTENT_HOST.test(name) || SESSION_ONLY_HOST.test(name) || ON_THE_FLY_HOST.test(name))
}
