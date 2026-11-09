// How the internal integrations domain reads what a page sent: the bounds on text, and the guards that say a field is what
// the command needs. A page is untrusted, so nothing here trusts a type or a length.
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { IntegrationType } from '../../contracts/index.js'
import { ENTRY_STATES } from '../../integrations/registry-model.js'
import type { EntryState, IntegrationEntry } from '../../integrations/registry-model.js'
import type { LoadMode, LoadRow } from '../../protocols/resolution/load-order.js'
import { MAX_ROWS } from './entry-codec.js'

/** The longest id and key the registry takes (`registry-edit.ts` and `entry-codec.ts` bound them the same). */
export const MAX_ID_LENGTH = 1024
export const MAX_KEY_LENGTH = 128
export const MAX_ADDRESS_LENGTH = 2048

export interface Request {
  readonly [field: string]: unknown
  readonly type?: unknown
}

export const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max
export const isType = (value: unknown): value is IntegrationType => typeof value === 'string' && (INTEGRATION_TYPES as readonly string[]).includes(value)
export const isState = (value: unknown): value is EntryState => typeof value === 'string' && (ENTRY_STATES as readonly string[]).includes(value)
export const isPosition = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < MAX_ROWS

const EXTENSION_PREFIX = 'chrome-extension://'
/** The extension an installed (not built-in) extension row stands for: its id, or undefined for any other row. */
export const extensionIdOf = (row: IntegrationEntry | undefined): string | undefined =>
  row !== undefined && row.type === 'extension' && !row.builtIn && row.id.startsWith(EXTENSION_PREFIX) ? row.id.slice(EXTENSION_PREFIX.length) : undefined

const isMode = (value: unknown): value is LoadMode => value === 'on' || value === 'ask' || value === 'off'

/** The rows of a request to arrange the load order: a list of `{ id, mode }`, each id once. */
export function loadRowsOf (value: unknown): LoadRow[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROWS) return undefined
  const rows: LoadRow[] = []
  for (const item of value as unknown[]) {
    const { id, mode } = (typeof item === 'object' && item !== null ? item : {}) as { id?: unknown, mode?: unknown }
    if (!isText(id, MAX_ID_LENGTH) || !isMode(mode) || rows.some((row) => row.id === id)) return undefined
    rows.push({ id, mode })
  }
  return rows
}
