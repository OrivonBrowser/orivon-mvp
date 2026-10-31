// The USB devices an installed Account may be offered now: the filters it declares, while a row of it is on and the person's record
// holds the device grant switched on. Read on every device decision, never kept. Plain TypeScript over the stores.
import { hidFilterToPattern } from '../../broker/policy/hid-pattern.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Pattern } from '../../contracts/index.js'
import { HID_GRANT_ID } from '../../standards/risk-table.js'
import type { IntegrationsService } from './integrations-service.js'

/** The patterns of the declared filters, or undefined while the grant is not held: not an installed Account, every row off, no filters, or the row switched off. */
export function hidPatternsOf (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal): readonly Pattern[] | undefined {
  const row = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal && entry.state !== 'off')
  const declaration = row?.declaration
  if (declaration?.type !== 'account' || declaration.hid === undefined || declaration.hid.length === 0) return undefined
  const record = integrations.grants.get(principal)
  if (record === undefined || record.type !== 'account' || record.stopped !== undefined || !record.grants.some((item) => item.id === HID_GRANT_ID && item.on)) return undefined
  return declaration.hid.map(hidFilterToPattern)
}

/** Whether the Account holds its device grant now. */
export const holdsHid = (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal): boolean => hidPatternsOf(integrations, principal) !== undefined

/**
 * Whether the Account that was granted devices is no longer an Account with that grant to keep: it is removed, declares no filters any
 * more, or the person switched the row off. Switching the whole Account off, or its publisher waiting to be accepted, is not an end:
 * its devices are not handed out meanwhile (`hidPatternsOf`) and are there again when it is back.
 */
export function hidGrantEnded (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal): boolean {
  const row = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal)
  if (row === undefined) return true
  const declaration = row.declaration
  if (declaration?.type !== 'account' || declaration.hid === undefined || declaration.hid.length === 0) return true
  const record = integrations.grants.get(principal)
  return record !== undefined && !record.grants.some((item) => item.id === HID_GRANT_ID && item.on)
}
