// The id of the row of the install question that asks for one capability kind, and the kind an id asks for. Types and two functions: the
// pages that draw a row's mark import this and nothing of the planning behind it.
import type { CapabilityKind } from '../../contracts/index.js'

/** The id prefix of the row that asks for one capability kind of the declaration's `capabilities`. */
export const CAPABILITY_GRANT_PREFIX = 'capability:'

/** The id of the row that asks for `kind`. */
export const capabilityGrantId = (kind: CapabilityKind): string => `${CAPABILITY_GRANT_PREFIX}${kind}`

/** The kind a row id asks for, or undefined when the id is not a capability row's. */
export const capabilityOfGrantId = (id: string): CapabilityKind | undefined => id.startsWith(CAPABILITY_GRANT_PREFIX) ? id.slice(CAPABILITY_GRANT_PREFIX.length) as CapabilityKind : undefined
