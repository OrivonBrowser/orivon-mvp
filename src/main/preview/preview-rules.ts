// What a preview is, as rules with no Electron in them: the names a preview has (its partition, its address, its short form), which
// requests it may make, and the book of the previews open now, with the bounds on them and the lines the report keeps of them.
// A preview is a tab that shows a folder the site kept on this computer, before anything is published; nothing it holds or asks is a
// site's, so none of this is ever keyed by an address on the web.

import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import type { InspectWatcher } from './preview-inspect-rules.js'

/** Previews open at once on this computer; each has a session of its own, so this is also how many sessions exist. */
export const MAX_PREVIEWS = 4
/** Previews one site (or one integration) holds open at once. */
export const MAX_PREVIEWS_PER_CALLER = 2
/** Inspections running at once on this computer. They are slots of their own after the previews', so an inspection never takes a tab's place and a tab never takes an inspection's. */
export const MAX_INSPECTIONS = 2
/** Inspections one site (or one integration) has running at once. */
export const MAX_INSPECTIONS_PER_CALLER = 1

const PARTITION_PREFIX = 'orivon-preview-'
const INSPECTION_PREFIX = 'orivon-inspect-'
const PARTITION_NAME = new RegExp(`^${PARTITION_PREFIX}(\\d+)$`)
const INSPECTION_NAME = new RegExp(`^${INSPECTION_PREFIX}(\\d+)$`)

/** The session a slot's preview or inspection runs in: a name with no `persist:` prefix, so it lives in memory and nowhere else. */
export function previewPartition (slot: number): string {
  return slot < MAX_PREVIEWS ? `${PARTITION_PREFIX}${String(slot)}` : `${INSPECTION_PREFIX}${String(slot - MAX_PREVIEWS)}`
}

/** The slot a session name belongs to, or undefined when the name is not a preview's or an inspection's. */
export function slotOfPartition (name: string): number | undefined {
  const match = PARTITION_NAME.exec(name)
  const slot = match === null ? NaN : Number(match[1])
  if (Number.isSafeInteger(slot) && slot < MAX_PREVIEWS && previewPartition(slot) === name) return slot
  const inspected = INSPECTION_NAME.exec(name)
  const index = inspected === null ? NaN : Number(inspected[1])
  const taken = MAX_PREVIEWS + index
  return Number.isSafeInteger(index) && index < MAX_INSPECTIONS && previewPartition(taken) === name ? taken : undefined
}

/** The host a preview's files are served from: the one the content has when it is published, which is what makes a relative or an absolute address inside the site mean the same thing in both. */
export function previewHost (cid: string): string {
  return `${cid}.ipfs.${ADDRESS_SUFFIX}`
}

export function previewOrigin (cid: string): string {
  return `https://${previewHost(cid)}`
}

/** A host name's label is 63 characters at most, and the content id is the label of a preview's address. */
export const MAX_HOST_LABEL = 63

/** A content id short enough to read in a tab and in the address bar: its first eight and last six characters. */
export function shortCid (cid: string): string {
  return `${cid.slice(0, 8)}...${cid.slice(-6)}`
}

/** What the tab and the address bar say, whatever the page calls itself: the word Preview and the short form of the content id. */
export function previewTitle (cid: string): string {
  return `Preview ${shortCid(cid)}`
}

/** Whether a request of the preview of `cid` stays inside it: its own files, and the `data:` and `blob:` addresses the page makes for itself. Anything else is refused whatever its kind. */
export function requestStaysInside (url: string, cid: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'data:') return true
  if (parsed.protocol === 'blob:') return parsed.origin === previewOrigin(cid)
  return parsed.protocol === 'https:' && parsed.host === previewHost(cid) && parsed.username === '' && parsed.password === ''
}

/** Whether a navigation of the main frame, or of a frame inside it, may go on: its own files, and a frame's empty or inline document. */
export function navigationStaysInside (url: string, cid: string, mainFrame: boolean): boolean {
  if (!mainFrame && (url === 'about:blank' || url === 'about:srcdoc')) return true
  return requestStaysInside(url, cid) && !url.startsWith('data:')
}

/** Who asked for a preview and what it shows. The caller is the site's (or the integration's) principal: the space the files are read from is its own. */
export interface PreviewOwner {
  readonly caller: string
  readonly cid: string
  /** The origin whose route the caller's reads follow, and the page that asked, as they were when it asked. */
  readonly origin: string | undefined
  readonly sender: number | undefined
}

export interface OpenPreview extends PreviewOwner {
  readonly slot: number
  readonly openedAt: number
  /** Files answered, and requests refused for leaving the preview, since it opened. */
  served: number
  blocked: number
  /** Set for an inspection: what its session's answers and refusals are told to. A tab's preview has none. */
  readonly watcher?: InspectWatcher
}

export type Opening =
  | { readonly ok: true, readonly preview: OpenPreview }
  | { readonly ok: false, readonly limit: 'caller' | 'all' }

export interface PreviewBookOptions {
  /** Where a line for the report goes. */
  readonly log: (line: string) => void
  readonly now?: () => number
}

/**
 * The previews and inspections open now, one per slot: the first `MAX_PREVIEWS` slots are tabs' previews and the `MAX_INSPECTIONS` after them
 * are inspections'. A slot whose session could not be emptied is quarantined for the life of the process and never handed out again, since
 * what it still holds is not known. What the book says of a preview is sizes and reasons, never a content id.
 */
export class PreviewBook {
  readonly #slots: Array<OpenPreview | 'quarantined' | undefined> = Array.from({ length: MAX_PREVIEWS + MAX_INSPECTIONS }, () => undefined)
  readonly #log: (line: string) => void
  readonly #now: () => number
  #opened = 0
  #closed = 0
  #refused = 0

  constructor (options: PreviewBookOptions) {
    this.#log = options.log
    this.#now = options.now ?? Date.now
  }

  /** How many previews opened, closed and were refused since this book was made, and how many are open. */
  get counts (): { readonly opened: number, readonly closed: number, readonly refused: number, readonly open: number } {
    return { opened: this.#opened, closed: this.#closed, refused: this.#refused, open: this.#open().length }
  }

  /** The previews open in tabs, or the inspections running. */
  #open (inspections = false): OpenPreview[] {
    return this.#slots.filter((slot, at): slot is OpenPreview => typeof slot === 'object' && (at >= MAX_PREVIEWS) === inspections)
  }

  /** The preview of `cid` that `caller` has open in a tab, if it has one: an inspection is never one a tab can be brought forward to. */
  existing (caller: string, cid: string): OpenPreview | undefined {
    return this.#open().find((preview) => preview.caller === caller && preview.cid === cid)
  }

  occupant (slot: number): OpenPreview | undefined {
    const held = this.#slots[slot]
    return typeof held === 'object' ? held : undefined
  }

  /** Takes a free slot for `owner`, or says which bound stops it. */
  open (owner: PreviewOwner): Opening {
    const own = this.#open().filter((preview) => preview.caller === owner.caller).length
    if (own >= MAX_PREVIEWS_PER_CALLER) return this.#stopped('caller', `a site holds at most ${String(MAX_PREVIEWS_PER_CALLER)} previews open`)
    const slot = this.#slots.slice(0, MAX_PREVIEWS).findIndex((held) => held === undefined)
    if (slot === -1) return this.#stopped('all', 'every preview this computer allows is open')
    const preview: OpenPreview = { ...owner, slot, openedAt: this.#now(), served: 0, blocked: 0 }
    this.#slots[slot] = preview
    this.#opened += 1
    this.#log(`[ipfs-preview] opened: ${String(this.#open().length)} open of ${String(MAX_PREVIEWS)}`)
    return { ok: true, preview }
  }

  /** The bound that stops `caller` running an inspection now, if one does: the reason is the report's. */
  #inspectionBound (caller: string): { readonly limit: 'caller' | 'all', readonly reason: string } | undefined {
    const own = this.#open(true).filter((preview) => preview.caller === caller).length
    if (own >= MAX_INSPECTIONS_PER_CALLER) return { limit: 'caller', reason: `a site runs at most ${String(MAX_INSPECTIONS_PER_CALLER)} inspection at a time` }
    if (this.#slots.slice(MAX_PREVIEWS).every((held) => held !== undefined)) return { limit: 'all', reason: 'every inspection this computer allows is running' }
    return undefined
  }

  /** Whether `caller` could run an inspection now, for work that is worth doing only when one can start; a refusal is recorded as `inspect`'s is. */
  canInspect (caller: string): boolean {
    const bound = this.#inspectionBound(caller)
    if (bound !== undefined) this.#stopped(bound.limit, bound.reason)
    return bound === undefined
  }

  /** Takes a free inspection slot for `owner`, whose session's answers `watcher` hears, or says which bound stops it. */
  inspect (owner: PreviewOwner, watcher: InspectWatcher): Opening {
    const bound = this.#inspectionBound(owner.caller)
    if (bound !== undefined) return this.#stopped(bound.limit, bound.reason)
    const slot = MAX_PREVIEWS + this.#slots.slice(MAX_PREVIEWS).findIndex((held) => held === undefined)
    const preview: OpenPreview = { ...owner, slot, openedAt: this.#now(), served: 0, blocked: 0, watcher }
    this.#slots[slot] = preview
    return { ok: true, preview }
  }

  #stopped (limit: 'caller' | 'all', reason: string): Opening {
    this.refused(reason)
    return { ok: false, limit }
  }

  /** Records that an inspection is about to run a folder handed in as a CAR: its size and block count, never what it holds. */
  handedIn (bytes: number, blocks: number): void {
    this.#log(`[ipfs-preview] inspecting a folder handed in: ${String(bytes)} bytes, ${String(blocks)} blocks`)
  }

  /** Records a request for a preview that was turned away, and why. */
  refused (reason: string): void {
    this.#refused += 1
    this.#log(`[ipfs-preview] refused: ${reason}`)
  }

  noteServed (slot: number): void {
    const preview = this.occupant(slot)
    if (preview !== undefined) preview.served += 1
  }

  noteBlocked (slot: number): void {
    const preview = this.occupant(slot)
    if (preview !== undefined) preview.blocked += 1
  }

  /** Takes back an opening that showed nothing: no session was used, so the slot is free and nothing was opened or closed. */
  withdraw (slot: number): void {
    if (this.occupant(slot) === undefined) return
    this.#slots[slot] = undefined
    this.#opened -= 1
  }

  /** Lets an inspection's slot go once its session has been emptied, and reports how it went: `ending` is a word, never a content id. */
  finish (slot: number, wiped: boolean, ending: string): void {
    const preview = this.occupant(slot)
    if (preview === undefined) return
    this.#slots[slot] = wiped ? undefined : 'quarantined'
    const millis = this.#now() - preview.openedAt
    this.#log(`[ipfs-preview] inspected: ${ending} after ${String(millis)} ms, ${String(preview.served)} files served, ${String(preview.blocked)} requests refused${wiped ? '' : ', its session could not be emptied and is not used again'}`)
  }

  /** Lets the slot go once its session has been emptied; `wiped` false keeps it out of use for good. */
  release (slot: number, wiped: boolean): void {
    const preview = this.occupant(slot)
    if (preview === undefined) return
    this.#slots[slot] = wiped ? undefined : 'quarantined'
    this.#closed += 1
    const seconds = Math.round((this.#now() - preview.openedAt) / 1000)
    this.#log(`[ipfs-preview] closed: after ${String(seconds)} s, ${String(preview.served)} files served, ${String(preview.blocked)} requests refused${wiped ? '' : ', its session could not be emptied and is not used again'}`)
  }
}
