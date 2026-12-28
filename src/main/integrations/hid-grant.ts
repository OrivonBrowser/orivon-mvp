// The USB devices an installed Account may be offered now: the filters the ledger holds for its principal under `devices.hid`, while a row of it
// is on, its record is not waiting for the person and its declaration still lists the filters. Read on every device decision, never kept.
// Plain TypeScript over the stores and the ledger.
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration, Pattern } from '../../contracts/index.js'
import type { IntegrationsService } from './integrations-service.js'
import type { LedgerReading } from './ledger-reading.js'

type Stores = Pick<IntegrationsService, 'entries' | 'grants'>

/** Whether the declaration of an installed Account lists device filters. */
const listsFilters = (declaration: Integration | undefined): boolean => (declaration?.capabilities?.devices?.hid?.length ?? 0) > 0

/** The patterns of the device grant the ledger holds for `principal`, or undefined while it is not held: not an installed Account, every row off, no filters declared, nothing granted. */
export function hidPatternsOf (integrations: Stores, ledger: LedgerReading, principal: Principal): readonly Pattern[] | undefined {
  const row = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal && entry.state !== 'off')
  const declaration = row?.declaration
  if (declaration?.type !== 'account' || !listsFilters(declaration)) return undefined
  const record = integrations.grants.get(principal)
  if (record === undefined || record.type !== 'account' || record.stopped !== undefined) return undefined
  const granted = ledger.grantedPatternsSync(principal, 'devices.hid')
  return granted === undefined || granted.length === 0 ? undefined : granted
}

/** Whether the Account holds its device grant now. */
export const holdsHid = (integrations: Stores, ledger: LedgerReading, principal: Principal): boolean => hidPatternsOf(integrations, ledger, principal) !== undefined

/**
 * Whether the Account that was granted devices is no longer an Account with that grant to keep: it is removed, declares no filters any
 * more, or the ledger no longer holds the grant. Switching the whole Account off, or its publisher waiting to be accepted, is not an end:
 * its devices are not handed out meanwhile (`hidPatternsOf`) and are there again when it is back. A principal the broker has not registered has not ended either: the ledger holds nothing for it yet, or for the whole run, so nothing can be said of its grant.
 */
export function hidGrantEnded (integrations: Stores, ledger: LedgerReading, principal: Principal): boolean {
  const row = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal)
  if (row === undefined) return true
  const declaration = row.declaration
  if (declaration?.type !== 'account' || !listsFilters(declaration)) return true
  if (!ledger.isRegisteredSync(principal)) return false
  const granted = ledger.grantedPatternsSync(principal, 'devices.hid')
  return granted === undefined || granted.length === 0
}
