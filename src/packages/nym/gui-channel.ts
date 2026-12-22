// What the package's own page and the hidden page say to each other: a channel of the origin (the two run in one session, so they share it and
// no other page does). The hidden page keeps the level and knows its tunnels; the other page only asks and shows. Pure data and checks.
import { isNymPrivacy } from './settings.js'
import type { NymPrivacy } from './settings.js'

export const GUI_CHANNEL = 'orivon-nym-page'

/** The `id` of a view the hidden page tells every page that asked, when something it shows changed. */
export const GUI_CHANGED = ''

export type TunnelsState = 'idle' | 'connecting' | 'ready' | 'failed'
const STATES: readonly string[] = ['idle', 'connecting', 'ready', 'failed']

export interface NymView {
  readonly privacy: NymPrivacy
  /** Tunnels up and coming up. */
  readonly open: number
  readonly connecting: number
  readonly state: TunnelsState
  /** Why, for a state that has a reason worth reading. */
  readonly reason?: string
}

export type GuiAsk =
  | { readonly id: string, readonly type: 'view' }
  | { readonly id: string, readonly type: 'privacy', readonly value: NymPrivacy }

export interface GuiAnswer { readonly id: string, readonly view: NymView }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0

export function askOf (message: unknown): GuiAsk | undefined {
  const { id, type, value } = (isObject(message) ? message : {}) as Record<string, unknown>
  if (typeof id !== 'string' || id === '' || id.length > 64) return undefined
  if (type === 'view') return { id, type }
  return type === 'privacy' && isNymPrivacy(value) ? { id, type, value } : undefined
}

export function answerOf (message: unknown): GuiAnswer | undefined {
  const { id, view } = (isObject(message) ? message : {}) as Record<string, unknown>
  if (typeof id !== 'string' || !isObject(view)) return undefined
  const { privacy, open, connecting, state, reason } = view
  if (!isNymPrivacy(privacy) || !isCount(open) || !isCount(connecting) || typeof state !== 'string' || !STATES.includes(state)) return undefined
  if (reason !== undefined && typeof reason !== 'string') return undefined
  return { id, view: { privacy, open, connecting, state: state as TunnelsState, ...(reason === undefined ? {} : { reason }) } }
}
