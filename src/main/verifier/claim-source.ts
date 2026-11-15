// What the verifier's followers read of the registry of integrations: the rows, what revokes one, what a row reaches, and the changes of each.

import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { RevocationOf } from '../integrations/registry-store.js'

/** What the claim reads of the registry of integrations. */
export interface ClaimSource {
  readonly entries: () => readonly IntegrationEntry[]
  readonly revocationOf: RevocationOf
  /**
   * What a row's host was started to reach, as one word that is `none` while it reaches nothing (`egressReachKey`). A scheme's claim names it, so a host that
   * moves its reach is a new claim and the verifier mounts the scheme's names anew. Absent: no row reaches anything.
   */
  readonly reachOf?: (entry: IntegrationEntry) => string
  readonly onChange: (listener: () => void) => () => void
  /** What each installed integration was accepted as, which says what code a row runs: a claim for a row follows it. Absent: no row names code, so a claim is for its row alone. */
  readonly grants?: {
    readonly get: (principal: Principal) => IntegrationGrant | undefined
    readonly onChange: (listener: (principal: Principal) => void) => () => void
  }
}
