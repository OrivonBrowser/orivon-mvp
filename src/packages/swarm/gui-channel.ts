// What the package's own page and the node's page say to each other: a channel of the origin (the two run in one session, so they share it and no other page does), the asks the page sends, and the
// answers the node's page gives. The node's page is the keeper of everything shown (the node's state, the batches it lists, the uploads under way, the node the person named); the other page only asks and
// shows. A typed token is in the `check` ask and in nothing the node's page sends back. Pure data and checks.
import type { BatchState } from '../../protocols/swarm-node/storage-plan.js'
import { BATCH_STATES } from '../../protocols/swarm-node/storage-plan.js'
import type { NodeKind } from './publisher/ports.js'
import type { NodeRoad } from './publisher/own-node/address.js'
import type { OwnNodeView } from './publisher/own-node/view.js'

/** The name of the channel. */
export const GUI_CHANNEL = 'orivon-swarm-page'

/** The most batches and uploads the page lists, the most characters of an address and of a token it sends. */
export const LISTED_BATCHES = 6
export const LISTED_UPLOADS = 5
export const MAX_ADDRESS = 512
export const MAX_TOKEN = 1024

export type GuiAsk =
  /** What the node's page holds now. It starts nothing. */
  | { readonly id: string, readonly type: 'view' }
  /** The batches of the node the person chose, read again. The browser's own node is asked only while it runs, and never started for it. */
  | { readonly id: string, readonly type: 'read' }
  | { readonly id: string, readonly type: 'check', readonly url: string, readonly token: string }
  | { readonly id: string, readonly type: 'choose', readonly node: NodeKind }
  | { readonly id: string, readonly type: 'forget' }

export type NodeState = 'off' | 'starting' | 'ready' | 'failed'
const NODE_STATES: readonly string[] = ['off', 'starting', 'ready', 'failed']

/** A batch as the page words it: how much it holds, how much of its fullest part is used, how long it lasts (`-1` without end). */
export interface GuiBatch {
  readonly state: BatchState
  readonly holds: number
  readonly fill: number
  readonly secondsLeft: number
}

/** An upload as the page lists it: its phase, the words the node's page wrote and its size. Never a reference, an id or a site. */
export interface GuiUpload {
  readonly phase: 'sending' | 'paused' | 'done' | 'failed'
  readonly words: string
  readonly bytes: number
  readonly files: number
}

export interface GuiView {
  readonly node: { readonly state: NodeState, readonly why?: string }
  readonly batches: readonly GuiBatch[]
  readonly uploads: readonly GuiUpload[]
  readonly own: OwnNodeView
}

export interface Said {
  readonly ok: boolean
  readonly words: string
}

export type GuiAnswer =
  | { readonly id: string, readonly ok: true, readonly view: GuiView, readonly said?: Said }
  | { readonly id: string, readonly ok: false, readonly reason: string }

/** The `id` of a view the node's page tells every page that asked, when something it shows changed. */
export const GUI_CHANGED = ''

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export function askOf (message: unknown): GuiAsk | undefined {
  const { id, type, url, token, node } = (isObject(message) ? message : {}) as Record<string, unknown>
  if (typeof id !== 'string' || id === '' || id.length > 64) return undefined
  if (type === 'view' || type === 'read' || type === 'forget') return { id, type }
  if (type === 'choose' && (node === 'builtin' || node === 'own')) return { id, type, node }
  return type === 'check' && typeof url === 'string' && url.length <= MAX_ADDRESS && typeof token === 'string' && token.length <= MAX_TOKEN ? { id, type, url, token } : undefined
}

const count = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

function batchOf (value: unknown): GuiBatch | undefined {
  const { state, holds, fill, secondsLeft } = (isObject(value) ? value : {}) as Record<string, unknown>
  if (typeof state !== 'string' || !(BATCH_STATES as readonly string[]).includes(state) || !count(holds) || !count(fill) || typeof secondsLeft !== 'number' || !Number.isFinite(secondsLeft)) return undefined
  return { state: state as BatchState, holds, fill, secondsLeft }
}

function uploadOf (value: unknown): GuiUpload | undefined {
  const { phase, words, bytes, files } = (isObject(value) ? value : {}) as Record<string, unknown>
  if ((phase !== 'sending' && phase !== 'paused' && phase !== 'done' && phase !== 'failed') || typeof words !== 'string' || !count(bytes) || !count(files)) return undefined
  return { phase, words, bytes, files }
}

function ownOf (value: unknown): OwnNodeView | undefined {
  const { chosen, named, url, shown, road, tokenKept, tokenLasts, checking, words } = (isObject(value) ? value : {}) as Record<string, unknown>
  if ((chosen !== 'own' && chosen !== 'builtin') || typeof named !== 'boolean' || typeof tokenKept !== 'boolean' || typeof tokenLasts !== 'boolean' || typeof checking !== 'boolean' || typeof words !== 'string') return undefined
  return {
    chosen, named, tokenKept, tokenLasts, checking, words,
    url: typeof url === 'string' && url !== '' ? url : undefined,
    shown: typeof shown === 'string' && shown !== '' ? shown : undefined,
    road: road === 'local' || road === 'route' ? road as NodeRoad : undefined
  }
}

/** The view a message holds, or undefined when it is none: an entry that is not a batch or an upload leaves the whole view unread. */
export function viewOf (value: unknown): GuiView | undefined {
  const { node, batches, uploads, own } = (isObject(value) ? value : {}) as Record<string, unknown>
  if (!isObject(node) || typeof node['state'] !== 'string' || !NODE_STATES.includes(node['state']) || (node['why'] !== undefined && typeof node['why'] !== 'string')) return undefined
  if (!Array.isArray(batches) || batches.length > LISTED_BATCHES || !Array.isArray(uploads) || uploads.length > LISTED_UPLOADS) return undefined
  const listed = batches.map(batchOf)
  const running = uploads.map(uploadOf)
  const held = ownOf(own)
  if (held === undefined || listed.some((each) => each === undefined) || running.some((each) => each === undefined)) return undefined
  return {
    node: { state: node['state'] as NodeState, ...(typeof node['why'] === 'string' ? { why: node['why'] } : {}) },
    batches: listed as GuiBatch[],
    uploads: running as GuiUpload[],
    own: held
  }
}

export function answerOf (message: unknown): GuiAnswer | undefined {
  const { id, ok, view, said, reason } = (isObject(message) ? message : {}) as Record<string, unknown>
  if (typeof id !== 'string') return undefined
  if (ok === true) {
    const held = viewOf(view)
    if (held === undefined) return undefined
    if (said === undefined) return { id, ok, view: held }
    const { ok: saidOk, words } = (isObject(said) ? said : {}) as Record<string, unknown>
    return typeof saidOk === 'boolean' && typeof words === 'string' ? { id, ok, view: held, said: { ok: saidOk, words } } : undefined
  }
  return ok === false && typeof reason === 'string' ? { id, ok, reason } : undefined
}
