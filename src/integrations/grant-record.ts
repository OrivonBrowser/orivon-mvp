// The record of what a person accepted when an integration was installed or updated. It is the shell's own record,
// never a capability grant, and it is asked only at install and update. Keyed by the integration's principal.

import type { IntegrationType, StandardCode } from '../contracts/index.js'
import { integrationPrincipal } from '../broker/policy/principal.js'
import type { Principal } from '../broker/policy/principal.js'
import type { ConformanceReport } from '../standards/conformance.js'
import type { Publisher, PublisherStop } from './publisher.js'
import type { EntryScope } from './registry-model.js'

/** One grant the install prompt listed. `id` is the type's name for the grant of the type itself, or another grant's own id. */
export interface IntegrationGrantItem {
  readonly id: string
  readonly risk: number
  /** The person may switch it off and keep the integration. */
  readonly optional: boolean
  readonly on: boolean
}

/** A code the integration calls, and the groups of it the person granted. */
export interface GrantedUse {
  readonly code: StandardCode
  readonly groups: readonly string[]
}

/** The conformance run made at install, with when it was made. */
export interface GrantConformance extends ConformanceReport {
  /** Milliseconds since the epoch. */
  readonly at: number
}

export interface IntegrationGrant {
  readonly principal: Principal
  readonly origin: string
  readonly declarationId: string
  readonly type: IntegrationType
  readonly scope: EntryScope
  readonly grants: readonly IntegrationGrantItem[]
  readonly uses: readonly GrantedUse[]
  /** The row that answers a code for this integration alone, by the id of its entry, in place of the browser's choice. */
  readonly providerOverrides: Readonly<Record<StandardCode, string>>
  /** The declaration the person accepted. A later change to it is ignored until accepted again. */
  readonly declarationHash: string
  /** The bundle of the offering site pinned for this integration. */
  readonly bundleHash?: string
  /** The `version` of the manifest the declaration was read from, as the site wrote it. Absent in a record written before it was kept, and for a built-in. */
  readonly version?: string
  readonly conformance?: GrantConformance
  /** For an Address list: how it described itself for each code when it was added or last updated (`pinOfList`), which a later description is held to. */
  readonly listPins?: Readonly<Record<StandardCode, string>>
  /** Who published the site when the person accepted it, read at a proven block. Absent: none was recorded, which stops the integration at the next check. Every later read is compared with this and nothing else. */
  readonly publisher?: Publisher
  /** Present while the integration waits for the person to accept its publisher: its rows are off and its host is not started. */
  readonly stopped?: PublisherStop
  /** Milliseconds since the epoch. */
  readonly grantedAt: number
}

/**
 * Whether the run earns 'Verified implementation': every vector that ran passed, and at least one of them expected a
 * value or a shape and no more than passed, because a run that passed only refusals shows nothing about what the integration does.
 */
export function isVerifiedImplementation (conformance: GrantConformance | undefined): boolean {
  if (conformance === undefined) return false
  return conformance.failed.length === 0 && conformance.passed === conformance.ran &&
    Number.isInteger(conformance.passed) && Number.isInteger(conformance.answered) && conformance.answered >= 1 && conformance.answered <= conformance.passed
}

/** Whether the record's principal is the one its origin and declaration id make, which a record read from a file must hold before it is trusted. */
export function hasOwnPrincipal (grant: IntegrationGrant): boolean {
  return integrationPrincipal(grant.origin, grant.declarationId) === grant.principal
}
