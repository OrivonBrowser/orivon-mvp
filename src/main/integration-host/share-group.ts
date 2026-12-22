// Which hosted Workers may run in one renderer process: the ones of one group (`shareGroup`). A group is who the code is from, what it
// does and the route it leaves by. A break out of V8 in one member reaches the others of its group, so what puts two together is only
// what the browser itself vouches for. Pure: see README.md.
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationType } from '../../contracts/index.js'
import type { TunnelKind } from '../route/route-state.js'
import type { HostKind } from './host-partition.js'

/** What a person signs (`payments`) is never built in the process that parses what the network sends (`reads`). */
export type ShareFamily = 'payments' | 'reads'

const PAYMENT_TYPES: readonly IntegrationType[] = ['crypto', 'link-scheme', 'payment', 'address-list']

export const familyOf = (type: IntegrationType): ShareFamily => PAYMENT_TYPES.includes(type) ? 'payments' : 'reads'

/** What a host that runs as a Worker is started from (`HostSpec.worker`): the path of its script in the bundle, and the declaration's type, which says who may share its page. */
export interface WorkerScript {
  readonly script: string
  readonly type: IntegrationType
}

/** Whether `bundleHash` is the hash of a packet this build carries for `origin`. */
export type IsCarried = (origin: string, bundleHash: string) => boolean

export interface ShareSubject {
  readonly principal: Principal
  readonly origin: string
  /** The bundle hash the person's record accepted, which the member's files are served against. */
  readonly bundleHash: string
  readonly type: IntegrationType
  /** An installed integration's host, one a site runs for itself, or the test of an install. */
  readonly kind: HostKind
  readonly route?: TunnelKind
}

/**
 * The name of the group `subject` is hosted in; two subjects share a process only when these are equal. The people code is from is the browser
 * itself for a packet it carries, and otherwise the origin: never a publisher account, since a name can pass to somebody without the agreement
 * of the people who added it, and never an id, a name or a manifest's word. The test of an install and a site's own host are alone.
 */
export function shareGroup (subject: ShareSubject, carried: IsCarried): string {
  if (subject.kind !== 'installed') return aloneGroup(subject.principal)
  const who = carried(subject.origin, subject.bundleHash) ? 'carried' : `origin:${subject.origin}`
  return JSON.stringify([who, familyOf(subject.type), subject.route ?? 'own'])
}

/** A group of one: no other principal's host is ever in it. Told apart from every shared group, which is an array of three. */
export const aloneGroup = (principal: Principal): string => JSON.stringify(['alone', principal])
