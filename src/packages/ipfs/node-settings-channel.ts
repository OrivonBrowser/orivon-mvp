// What the package's own page and the node's page say to each other about the node's settings: a channel of the origin (the two run in one session, so they share it and no other page
// does), the asks the page sends, and the answers the node's page gives. The node's page is the keeper of the values; the other page only asks and shows. Pure data and checks.
import type { NodeSetting } from '../../main/announce/node-settings-hook.js'
import type { NodeValues } from './node-values.js'

/** The name of the channel. */
export const SETTINGS_CHANNEL = 'orivon-ipfs-node-settings'

export type SettingsAsk = { readonly id: string, readonly type: 'view' } | { readonly id: string, readonly type: 'set', readonly setting: NodeSetting, readonly value: unknown }

export type SettingsAnswer =
  | { readonly id: string, readonly ok: true, readonly view: NodeValues }
  | { readonly id: string, readonly ok: false, readonly reason: string }

/** The values a node tells every page that asked, when one changed: the `id` is empty. */
export const SETTINGS_CHANGED = ''

const SETTINGS: readonly string[] = ['lookupService', 'relay', 'announce']

export function askOf (message: unknown): SettingsAsk | undefined {
  const { id, type, setting, value } = (typeof message === 'object' && message !== null ? message : {}) as Record<string, unknown>
  if (typeof id !== 'string' || id === '' || id.length > 64) return undefined
  if (type === 'view') return { id, type }
  if (type === 'set' && typeof setting === 'string' && SETTINGS.includes(setting)) return { id, type, setting: setting as NodeSetting, value }
  return undefined
}

export function viewOf (value: unknown): NodeValues | undefined {
  const { lookupService, publishRelay, keepAnnounced } = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof NodeValues, unknown>>
  return typeof lookupService === 'boolean' && typeof publishRelay === 'string' && typeof keepAnnounced === 'boolean' ? { lookupService, publishRelay, keepAnnounced } : undefined
}

export function answerOf (message: unknown): SettingsAnswer | undefined {
  const { id, ok, view, reason } = (typeof message === 'object' && message !== null ? message : {}) as Record<string, unknown>
  if (typeof id !== 'string') return undefined
  if (ok === true) {
    const held = viewOf(view)
    return held === undefined ? undefined : { id, ok, view: held }
  }
  return ok === false && typeof reason === 'string' ? { id, ok, reason } : undefined
}
