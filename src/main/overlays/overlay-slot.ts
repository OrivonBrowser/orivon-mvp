// What the overlay host keeps of each declared overlay in a window, and the calls it makes to that overlay's handler alone.
import type { FocusTarget, OverlayViewHandle } from './overlay-view.js'
import type { OverlayAnchor, OverlayDef, OverlayHandler, OverlayReady } from './overlay-types.js'

export const DEFAULT_HEIGHT = { initial: 180, min: 120, max: 460 }

export interface Slot {
  readonly def: OverlayDef
  handler: OverlayHandler | null
  view: OverlayViewHandle | null
  pageReady: boolean
  /** The page has asked for its first show and has not been answered: events wait for that answer, which carries them. */
  awaitingReply: boolean
  /** The show result the page has not fetched yet. */
  pending: Promise<OverlayReady> | null
  queued: unknown[]
  open: boolean
  /** The handler's `closed` hook is running: what it sends reaches a page that is ready, though the overlay is no longer open. */
  closing: boolean
  anchor: OverlayAnchor | undefined
  height: number
  returnTo: FocusTarget | undefined
  lastBlurCloseAt: number
  /** A `never` overlay whose handler asked for the keyboard: it behaves as `take` until it closes. */
  focusTaken: boolean
  /** Shown, but its page has not drawn a show yet: it joins the window when the page says it has, so nobody sees an empty card and a view does not take the keyboard as its first page commits. */
  attachWhenReady: boolean
  /** The page has drawn a show since its view was built: the next show goes on screen at once. */
  drawn: boolean
  /** What the last show answered, kept for a view built again for it. */
  result: Promise<OverlayReady> | null
  /** Destroys a closed `warm` view, or one built ahead of a click, once it has gone unused. */
  idleTimer: ReturnType<typeof setTimeout> | null
  /** Builds the view of a show that has not drawn after `STUCK_MS` again. */
  stuckTimer: ReturnType<typeof setTimeout> | null
}

export function newSlot (def: OverlayDef): Slot {
  return {
    def, handler: null, view: null, pageReady: false, awaitingReply: false, pending: null, queued: [], open: false, closing: false,
    anchor: undefined, height: def.height?.initial ?? DEFAULT_HEIGHT.initial, returnTo: undefined, lastBlurCloseAt: 0, focusTaken: false, attachWhenReady: false, drawn: false, result: null, idleTimer: null, stuckTimer: null
  }
}

/** A dock and a pane sit flush against the window, so they have no rounded corners; an exact place names its own. */
export function cornerRadius (placement: OverlayDef['placement']): number | undefined {
  if (placement.kind === 'dock' || placement.kind === 'pane') return 0
  return placement.kind === 'exact' ? placement.radius : undefined
}

export async function showResult (handler: OverlayHandler, payload: unknown): Promise<OverlayReady> {
  try {
    return { shown: true, payload: await handler.show?.(payload) }
  } catch (error) {
    console.error('[overlay] show failed', error)
    return { shown: true, payload: undefined }
  }
}

/** The overlay may be under a pointer that was not aimed at it: it moved, or its window came back in front. */
export function tellMoved (slot: Slot): void {
  try { slot.handler?.moved?.() } catch (error) { console.error('[overlay] moved hook failed', error) }
}
