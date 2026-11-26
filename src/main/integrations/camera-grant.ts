// Whether an installed Account may use the camera in its panel now: it declares the camera, a row of it is on, and the person's record
// holds the camera grant switched on. Read on every decision, never kept. Plain TypeScript over the stores.
import type { Principal } from '../../broker/policy/principal.js'
import { CAMERA_GRANT_ID } from '../../standards/risk-table.js'
import type { IntegrationsService } from './integrations-service.js'

type Stores = Pick<IntegrationsService, 'entries' | 'grants'>

/** Whether the Account holds its camera grant now: an installed Account, a row of it on, a record that is not waiting for the person, and the camera item on. */
export function holdsCamera (integrations: Stores, principal: Principal): boolean {
  const row = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal && entry.state !== 'off')
  const declaration = row?.declaration
  if (declaration?.type !== 'account' || declaration.camera !== true) return false
  const record = integrations.grants.get(principal)
  return record !== undefined && record.type === 'account' && record.stopped === undefined && record.grants.some((item) => item.id === CAMERA_GRANT_ID && item.on)
}

/**
 * Whether the Account that was granted the camera is no longer an Account with that grant to keep: it is removed, declares the camera no
 * more, or the person switched the row off. Switching the whole Account off, or its publisher waiting to be accepted, is not an end: the
 * camera is not handed out meanwhile (`holdsCamera`) and is there again when it is back.
 */
export function cameraGrantEnded (integrations: Stores, principal: Principal): boolean {
  const row = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal)
  if (row === undefined) return true
  const declaration = row.declaration
  if (declaration?.type !== 'account' || declaration.camera !== true) return true
  const record = integrations.grants.get(principal)
  return record !== undefined && !record.grants.some((item) => item.id === CAMERA_GRANT_ID && item.on)
}
