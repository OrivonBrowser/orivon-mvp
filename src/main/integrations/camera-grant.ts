// Whether an installed Account may use the camera in its panel now: it declares the camera, a row of it is on, its record is not waiting for the
// person and the ledger holds its `media.camera` grant. Read on every decision, never kept. Plain TypeScript over the stores and the ledger.
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationsService } from './integrations-service.js'
import type { LedgerReading } from './ledger-reading.js'

type Stores = Pick<IntegrationsService, 'entries' | 'grants'>

/** Whether the ledger holds the camera for `principal`: a grant of the kind, which has no patterns to be empty of. */
const granted = (ledger: LedgerReading, principal: Principal): boolean => ledger.grantedPatternsSync(principal, 'media.camera') !== undefined

/** Whether the Account holds its camera grant now: an installed Account, a row of it on, a record that is not waiting for the person, and the grant in the ledger. */
export function holdsCamera (integrations: Stores, ledger: LedgerReading, principal: Principal): boolean {
  const row = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal && entry.state !== 'off')
  const declaration = row?.declaration
  if (declaration?.type !== 'account' || declaration.capabilities?.media?.camera !== true) return false
  const record = integrations.grants.get(principal)
  return record !== undefined && record.type === 'account' && record.stopped === undefined && granted(ledger, principal)
}

/**
 * Whether the Account that was granted the camera is no longer an Account with that grant to keep: it is removed, declares the camera no
 * more, or the ledger no longer holds the grant. Switching the whole Account off, or its publisher waiting to be accepted, is not an end: the
 * camera is not handed out meanwhile (`holdsCamera`) and is there again when it is back.
 */
export function cameraGrantEnded (integrations: Stores, ledger: LedgerReading, principal: Principal): boolean {
  const row = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal)
  if (row === undefined) return true
  const declaration = row.declaration
  if (declaration?.type !== 'account' || declaration.capabilities?.media?.camera !== true) return true
  return !granted(ledger, principal)
}
