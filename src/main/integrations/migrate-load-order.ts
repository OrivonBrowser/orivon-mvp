// Brings the load order a profile's settings file held (`web3.loadOrder`, which the registry of integrations replaced) into
// the registry's data-gathering rows, at each start while the file still holds it. The rows take the modes and the order the
// text gives them, and the key leaves the file once the registry has kept the result: from then on the rows are the order, and
// a later start must not put the file's order back over what the person changed since.
import { parseLoadOrder } from '../../protocols/resolution/load-order.js'
import { applyLoadOrder, loadOrderOf } from './builtins/loading.js'
import type { IntegrationsService } from './integrations-service.js'
import type { CarriedRow, EarlierMode } from './registry-assembly.js'

/** What the settings store offers for a key it no longer owns. */
export interface RetiredLoadOrder {
  readonly retiredValue: (key: 'web3.loadOrder') => unknown
  readonly dropRetired: (key: 'web3.loadOrder') => void
}

export interface LoadOrderMigrationDeps {
  readonly service: IntegrationsService
  readonly settings: RetiredLoadOrder
  /** The rows the build's packets took over from earlier built-in rows: a word of the text for an earlier row stands as the row that took over, in the mode the text gives it. */
  readonly carries?: readonly CarriedRow[]
  readonly log?: (message: string) => void
}

/**
 * What the start did: `none` the file held nothing to bring over, `migrated` the registry now holds its order (a row whose packet is not added yet holds the mode the file gave it, which the row takes as it arrives), `refused` the
 * registry could not keep it (the file keeps it for the next start), `private-session` a private window keeps the registry as
 * its copy holds it and reads nothing from the file.
 */
export type LoadOrderMigration = 'none' | 'migrated' | 'refused' | 'private-session'

export function migrateLoadOrder (deps: LoadOrderMigrationDeps): LoadOrderMigration {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const { service, settings } = deps
  if (service.privateSession) return 'private-session'
  const value = settings.retiredValue('web3.loadOrder')
  if (value === undefined) return 'none'
  const rows = typeof value === 'string' ? parseLoadOrder(value, new Map((deps.carries ?? []).map((carry) => [carry.from, carry.to]))) : undefined
  if (rows === undefined) {
    // What the file holds is not an order this build reads, so the registry's order stands.
    log('[integrations] the load order the settings file holds is not one this build reads and was left out')
    settings.dropRetired('web3.loadOrder')
    return 'none'
  }
  const result = service.change(applyLoadOrder(rows))
  if (!result.ok) {
    log(`[integrations] the load order the settings file holds could not be brought into the registry: ${result.reason}`)
    return 'refused'
  }
  // A row that took over from an earlier one and whose packet is not added yet takes the mode the file gave it as it arrives: dropping the key now would let it arrive in its declared mode.
  const held = new Set(loadOrderOf(service.entries()).map((row) => row.id))
  const late: EarlierMode[] = (deps.carries ?? []).flatMap((carry) => {
    const row = rows.find((each) => each.id === carry.to)
    return row === undefined || held.has(row.id) ? [] : [{ carry, mode: row.mode }]
  })
  if (late.length > 0 && !service.keepEarlierModes(late)) {
    log('[integrations] the modes the settings file holds for rows that are not in the registry yet could not be kept')
    return 'refused'
  }
  settings.dropRetired('web3.loadOrder')
  return 'migrated'
}

/**
 * What a start does with the load order the person kept: what was kept for an earlier build's built-in rows goes to the rows of the packets that took them over, and the settings file's
 * order, if it still holds one, is read after and overrides, as it always did.
 */
export function carryAndMigrateLoadOrder (deps: LoadOrderMigrationDeps & { readonly carries: readonly CarriedRow[] }): LoadOrderMigration {
  deps.service.carryModes(deps.carries)
  return migrateLoadOrder(deps)
}
