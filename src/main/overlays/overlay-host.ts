// The per-window overlay host: when each declared overlay exists, where it
// sits, when it closes and where focus goes after. It knows no feature; a
// feature is an OverlayDef (./overlay-types.ts). Views are built lazily, so a
// window carries no overlay renderer until something first shows or warms one.
import type { BaseWindow, View, WebContents, WebContentsView } from 'electron'
import { OVERLAY_EVENT_CHANNEL } from '../channels.js'
import type { Bounds } from '../shell/tab-types.js'
import { isEchoOfClose } from '../shell/press-stamps.js'
import { onThemeUpdated } from '../shell/theme-colors.js'
import { recordPopoverShown } from '../shell/view-background-test-hook.js'
import type { WindowContext } from '../shell/window-context.js'
import { isAnchor, overlayBounds } from './overlay-bounds.js'
import { createOverlayView, focusedContents } from './overlay-view.js'
import type { FocusTarget, OverlayViewHandle } from './overlay-view.js'
import type { OverlayAnchor, OverlayCloseReason, OverlayDef, OverlayHandler, OverlayHost, OverlayReady } from './overlay-types.js'

const DEFAULT_HEIGHT = { initial: 180, min: 120, max: 460 }

/** How long a `warm` overlay's view stays after it closes, shown again or not, before its renderer is given back. */
const IDLE_DESTROY_MS = 60_000
/** The same for a `fresh` overlay's view built ahead of a click that never came. */
const AHEAD_MS = 10_000
/** How long a shown overlay's page may take to draw before its view is given up and built once more: a page that never loaded would otherwise never show. */
const STUCK_MS = 5_000

/** Events sent before the page has said `ready` are held, up to this many, and delivered once it has. */
const QUEUE_LIMIT = 32
/** How many pixel columns a cover as wide as the window leaves uncovered at its right edge. */
const COVER_GAP = 1

export interface OverlayHostDeps {
  win: BaseWindow
  contentView: View
  /** The caller's own `import.meta.dirname`. */
  dirname: string
  defs: readonly OverlayDef[]
  context: () => WindowContext
  /** The tab area, as the window lays it out now. */
  area: () => Bounds
  /** The pane of the tab in front, when the area is split between two: where a bar or a sheet about that tab goes. */
  paneArea?: () => Bounds
  activeContents: () => WebContents | undefined
}

export type OverlayHostHandle = OverlayHost & {
  /** Puts a legacy panel under the same close-all and relayout rules. `close` must be idempotent. `restack`, when given, lifts the panel's own view: the host calls it after the bars and before the popups, so a bar re-added on a state push never covers an open panel. */
  adopt: (panel: { close: () => void, isOpen?: () => boolean }, restack?: () => void) => void
  /** Closes the popup overlays but not the adopted panels: for a panel that toggles itself after. */
  closeOverlays: () => void
  tabSwitched: () => void
  navigated: () => void
  relayout: () => void
  restack: () => void
  dispose: () => void
}

interface Slot {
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

/** A dock and a pane sit flush against the window, so they have no rounded corners; an exact place names its own. */
function cornerRadius (placement: OverlayDef['placement']): number | undefined {
  if (placement.kind === 'dock' || placement.kind === 'pane') return 0
  return placement.kind === 'exact' ? placement.radius : undefined
}

async function showResult (handler: OverlayHandler, payload: unknown): Promise<OverlayReady> {
  try {
    return { shown: true, payload: await handler.show?.(payload) }
  } catch (error) {
    console.error('[overlay] show failed', error)
    return { shown: true, payload: undefined }
  }
}

export function createOverlayHost (deps: OverlayHostDeps): OverlayHostHandle {
  const slots = new Map<string, Slot>()
  for (const def of deps.defs) {
    if (slots.has(def.name)) throw new Error(`overlay "${def.name}" is declared twice`)
    slots.set(def.name, {
      def, handler: null, view: null, pageReady: false, awaitingReply: false, pending: null, queued: [], open: false, closing: false,
      anchor: undefined, height: def.height?.initial ?? DEFAULT_HEIGHT.initial, returnTo: undefined, lastBlurCloseAt: 0, focusTaken: false, attachWhenReady: false, drawn: false, result: null, idleTimer: null, stuckTimer: null
    })
  }
  const adopted: Array<{ close: () => void, isOpen: () => boolean, restack?: (() => void) | undefined }> = []
  /** Open slots, oldest first: the order they were shown in. */
  let openOrder: Slot[] = []
  let disposed = false

  const openSlots = (): Slot[] => [...openOrder]

  function boundsFor (slot: Slot, contentHeight: number = slot.height): Electron.Rectangle {
    const { width, height } = deps.win.getContentBounds()
    const limits = { min: slot.def.height?.min ?? DEFAULT_HEIGHT.min, max: slot.def.height?.max ?? DEFAULT_HEIGHT.max }
    const { placement } = slot.def
    const inPane = placement.kind === 'area' || (placement.kind === 'pane' && placement.scope !== 'tab-area')
    const area = inPane ? deps.paneArea?.() ?? deps.area() : deps.area()
    const rect = overlayBounds(slot.def.placement, slot.anchor, { width, height, area }, contentHeight, limits)
    // An opaque cover as wide as the window leaves its last pixel column uncovered; a clear one, which blocks input, does not: see README.md's Design notes.
    return slot.def.layer === 'cover' && slot.def.surface !== 'clear' && rect.width >= width ? { ...rect, width: rect.width - COVER_GAP } : rect
  }

  function handlerFor (slot: Slot): OverlayHandler {
    slot.handler ??= slot.def.attach({
      ...deps.context(),
      send: (event) => { send(slot.def.name, event) },
      close: () => { closeSlot(slot, 'request') },
      focusView: () => {
        const view = slot.view
        if (slot.open && view !== null && !view.isDestroyed() && !inBackground()) view.focus()
      },
      viewBounds: () => {
        const view = slot.view
        return view === null || view.isDestroyed() ? null : { bounds: view.getBounds(), zoom: view.zoomFactor() }
      },
      room: () => boundsFor(slot, slot.def.height?.max ?? DEFAULT_HEIGHT.max).height,
      returnFocusToChrome: () => {
        const chrome = (deps.context().window.chrome as Partial<WebContentsView> | undefined)?.webContents
        if (slot.open && chrome !== undefined) slot.returnTo = chrome
      },
      takeFocus: () => {
        const view = slot.view
        if (!slot.open || view === null || slot.def.focus === 'take' || slot.focusTaken || inBackground()) return
        slot.focusTaken = true
        view.focusWhenReady(() => slot.open && slot.view === view)
      }
    })
    return slot.handler
  }

  /** What this window may hand focus back to: its own chrome, or the tab in front now. A view of another window, or a tab since switched away from, is not. */
  function ownTarget (target: FocusTarget | undefined): FocusTarget | undefined {
    if (target === undefined || target.isDestroyed()) return undefined
    const chrome = deps.context().window.chrome as Partial<WebContentsView> | undefined
    if (chrome?.webContents?.id === target.id) return target
    return deps.activeContents()?.id === target.id ? target : undefined
  }

  /** True when the person is in another window of this app: an overlay shown here must not pull focus there. */
  function inBackground (): boolean {
    if (deps.win.isFocused()) return false
    return deps.context().services.windows.all().some((other) => other.window !== deps.win && !other.window.isDestroyed() && other.window.isFocused())
  }

  /** Where focus goes back to: what held it before this overlay took it, if this window still owns it, else the active tab. */
  function restoreFocus (slot: Slot, reason: OverlayCloseReason): void {
    // A click into the page is the person's own choice of where focus goes; a closed window has nowhere to put it.
    if (reason === 'blur' || reason === 'window-closed' || reason === 'replaced') return
    // An overlay that outlives tab switches (the restore bar) would otherwise return to the tab it was shown over.
    const before = reason === 'tab-switch' ? undefined : ownTarget(slot.returnTo)
    const target = before ?? deps.activeContents()
    if (target !== undefined && !target.isDestroyed()) target.focus()
  }

  function buildView (slot: Slot): OverlayViewHandle {
    let mine: OverlayViewHandle | undefined
    const current = (): boolean => mine !== undefined && slot.view === mine
    mine = createOverlayView({
      dirname: deps.dirname,
      def: slot.def,
      radius: cornerRadius(slot.def.placement),
      port: {
        ready: () => {
          if (!current()) return { shown: false }
          slot.pageReady = true
          slot.awaitingReply = true
          const waiting = slot.pending ?? Promise.resolve<OverlayReady>({ shown: false })
          slot.pending = null
          // The events go in the reply itself: sent beside it they could reach the page first, and a page that
          // resets on its first show would throw them away.
          return waiting.then((reply): OverlayReady => {
            if (!current()) return { shown: false }
            slot.awaitingReply = false
            if (!slot.open) return { shown: false }
            const events = slot.queued.splice(0)
            return events.length === 0 ? reply : { ...reply, events }
          })
        },
        request: (command) => current() ? slot.handler?.request(command) : undefined,
        size: (height, drawn) => {
          if (!current() || !slot.open) return
          // A dock's or a pane's height is the window's, an exact place's the feature's, never the content's.
          if (slot.def.placement.kind !== 'dock' && slot.def.placement.kind !== 'pane' && slot.def.placement.kind !== 'exact') {
            slot.height = height
            slot.view?.setBounds(boundsFor(slot))
          }
          if (!drawn) return
          slot.drawn = true
          if (slot.attachWhenReady && mine !== undefined) joinWindow(slot, mine)
        },
        close: (reason) => { if (current()) closeSlot(slot, reason) }
      },
      onKey: (key) => current() && slot.open && slot.handler?.key?.(key) === true,
      onBlur: () => { if (current() && slot.open && slot.def.closeOn.blur) closeSlot(slot, 'blur') },
      onGone: () => { if (current()) discardView(slot) },
      onTake: () => {
        if (!current() || !slot.open) return
        try { slot.handler?.focused?.() } catch (error) { console.error('[overlay] focused hook failed', error) }
      },
      // A click gave focus to a view that must never hold it: hand it straight back.
      onFocus: () => { if (current() && slot.open && slot.def.focus === 'never' && !slot.focusTaken) restoreFocus(slot, 'request') }
    })
    slot.view = mine
    slot.pageReady = false
    slot.awaitingReply = false
    slot.drawn = false
    slot.height = slot.def.height?.initial ?? DEFAULT_HEIGHT.initial
    return mine
  }

  /** Puts an open overlay's view in the window, counts it as on screen and gives it the keyboard when it takes it. */
  function joinWindow (slot: Slot, view: OverlayViewHandle): void {
    slot.attachWhenReady = false
    cancelStuck(slot)
    try {
      view.attach(deps.contentView)
      restack()
      recordPopoverShown(view.id, true)
      if (slot.def.focus === 'take' && !inBackground()) view.focusWhenReady(() => slot.open && slot.view === view)
    } catch (error) {
      console.error(`[overlay] attaching "${slot.def.name}" failed`, error)
      closeSlot(slot, 'request')
    }
  }

  function cancelStuck (slot: Slot): void {
    if (slot.stuckTimer !== null) clearTimeout(slot.stuckTimer)
    slot.stuckTimer = null
  }

  /** Gives a show whose page draws nothing for `STUCK_MS` a new view, once. The overlay stays open: closing it would answer a question nobody saw. */
  function watchStuck (slot: Slot): void {
    cancelStuck(slot)
    slot.stuckTimer = setTimeout(() => {
      slot.stuckTimer = null
      if (disposed || !slot.open || !slot.attachWhenReady) return
      console.error(`[overlay] "${slot.def.name}" drew nothing in ${String(STUCK_MS)} ms: its view is built again`)
      const old = slot.view
      const view = buildView(slot)
      old?.destroy()
      slot.pending = slot.result
      view.setBounds(boundsFor(slot))
    }, STUCK_MS)
    slot.stuckTimer.unref()
  }

  const ensureView = (slot: Slot): OverlayViewHandle =>
    slot.view !== null && !slot.view.isDestroyed() ? slot.view : buildView(slot)

  /** A dead renderer is not a destroyed webContents, so `ensureView` would keep handing it out: close the slot and drop the view, and the next show or prewarm builds a fresh one. */
  function discardView (slot: Slot): void {
    closeSlot(slot, 'request')
    cancelIdle(slot)
    if (!disposed && slot.view !== null && !slot.view.isDestroyed()) slot.view.detach(deps.contentView)
    slot.view?.destroy()
    slot.view = null
    slot.pageReady = false
    slot.awaitingReply = false
    slot.attachWhenReady = false
    slot.pending = null
    slot.queued = []
  }

  function cancelIdle (slot: Slot): void {
    if (slot.idleTimer === null) return
    clearTimeout(slot.idleTimer)
    slot.idleTimer = null
  }

  /** Starts the countdown that gives a closed view's renderer back; any show or prewarm in between starts it over. */
  function armIdle (slot: Slot): void {
    cancelIdle(slot)
    if (slot.def.keep === 'resident' || disposed || slot.open || slot.view === null) return
    slot.idleTimer = setTimeout(() => {
      slot.idleTimer = null
      if (disposed || slot.open) return
      // A closed warm view is still a hidden child of the window: take it out before its renderer goes.
      if (slot.view !== null && !slot.view.isDestroyed()) slot.view.detach(deps.contentView)
      slot.view?.destroy()
      slot.view = null
      slot.pageReady = false
      slot.awaitingReply = false
      slot.pending = null
      slot.queued = []
    }, slot.def.keep === 'fresh' ? AHEAD_MS : IDLE_DESTROY_MS)
    slot.idleTimer.unref()
  }

  function closeSlot (slot: Slot, reason: OverlayCloseReason): void {
    if (!slot.open) return
    slot.open = false
    openOrder = openOrder.filter((other) => other !== slot)
    slot.pending = null
    slot.queued = []
    slot.awaitingReply = false
    const neverJoined = slot.attachWhenReady
    slot.attachWhenReady = false
    slot.result = null
    cancelStuck(slot)
    const view = slot.view
    if (view !== null && !view.isDestroyed()) {
      if (!disposed && !neverJoined) {
        // A view kept for the next show (`warm`, `resident`) stays in the window, hidden: see OverlayViewHandle.hide.
        if (slot.def.keep === 'fresh') view.detach(deps.contentView)
        else view.hide()
      }
      recordPopoverShown(view.id, false)
    }
    if (reason === 'blur') slot.lastBlurCloseAt = Date.now()
    slot.closing = true
    try { slot.handler?.closed?.(reason) } catch (error) { console.error('[overlay] closed hook failed', error) } finally { slot.closing = false }
    // The hook may have shown this overlay again (the next of a queue): its view and focus are in use now.
    if (slot.open) return
    if (slot.def.keep === 'fresh' || disposed) {
      view?.destroy()
      slot.view = null
      slot.pageReady = false
    } else {
      armIdle(slot)
    }
    if (slot.def.focus === 'take' || slot.focusTaken) restoreFocus(slot, reason)
    slot.focusTaken = false
    slot.returnTo = undefined
  }

  function closeOverlayPopups (except: Slot | undefined, reason: OverlayCloseReason): void {
    for (const slot of openSlots()) if (slot.def.layer === 'popup' && slot !== except) closeSlot(slot, reason)
  }

  function closePopups (except: Slot | undefined, reason: OverlayCloseReason): void {
    closeOverlayPopups(except, reason)
    for (const panel of adopted) panel.close()
  }

  function restack (): void {
    if (disposed) return
    const joined = (layer: OverlayDef['layer']): Slot[] => openOrder.filter((other) => other.def.layer === layer && !other.attachWhenReady)
    /** Puts the slot's view on top, then lets its handler lift a view of its own that must stay right over it. */
    const lift = (slot: Slot): void => {
      slot.view?.attach(deps.contentView)
      try { slot.handler?.restacked?.() } catch (error) { console.error('[overlay] restacked hook failed', error) }
    }
    // A cover that blocks input goes last of the covers, so no other tab's cover lies over it.
    for (const slot of [...joined('cover').filter((other) => other.def.blocksInput !== true), ...joined('cover').filter((other) => other.def.blocksInput === true)]) lift(slot)
    for (const slot of joined('bar')) lift(slot)
    for (const panel of adopted) {
      try { panel.restack?.() } catch (error) { console.error('[overlay] restacking an adopted panel failed', error) }
    }
    for (const slot of joined('popup')) lift(slot)
  }

  function show (name: string, anchor?: OverlayAnchor, payload?: unknown): void {
    const slot = slots.get(name)
    if (slot === undefined || disposed) return
    cancelIdle(slot)
    // Read before a replaced popup closes: focus inside it belongs to whatever that popup itself was going to give it back to.
    const chromeView = deps.context().window.chrome as Partial<WebContentsView> | undefined
    const focused = focusedContents([...openSlots().map((other) => other.view ?? undefined), chromeView?.webContents, deps.activeContents()])
    const holder = focused === undefined ? undefined : openSlots().find((other) => other.view?.id === focused.id)
    const before = holder === undefined ? focused : holder.returnTo
    if (slot.def.layer === 'popup') closePopups(slot, 'replaced')
    const wasOpen = slot.open
    if (!wasOpen) slot.returnTo = ownTarget(before)
    const handler = handlerFor(slot)
    const view = ensureView(slot)
    // An anchor that is not a rectangle of numbers is not a place: keep the last good one.
    slot.anchor = isAnchor(anchor) ? anchor : slot.anchor
    slot.open = true
    if (!wasOpen) openOrder.push(slot)
    // A throw past this point (a view that cannot take bounds, or attach) must not leave the slot open with nothing
    // on screen: the next toggle would read as a close and the overlay could never open again.
    try {
      view.setBounds(boundsFor(slot))
      const result = showResult(handler, payload)
      // The handler runs at once, and may close this overlay or open another popup over it: nothing is left to attach then.
      if (!slot.open || slot.view !== view) return
      if (slot.pageReady) {
        void result.then((reply) => {
          if (slot.open && slot.view === view && reply.shown) view.send(OVERLAY_EVENT_CHANNEL, { type: 'show', payload: reply.payload })
        }).catch((error: unknown) => { console.error('[overlays] showing an overlay failed:', error) })
      } else {
        slot.pending = result
      }
      slot.result = result
      if (slot.drawn) joinWindow(slot, view)
      else if (!slot.attachWhenReady) {
        slot.attachWhenReady = true
        watchStuck(slot)
      }
    } catch (error) {
      console.error(`[overlay] showing "${slot.def.name}" failed`, error)
      closeSlot(slot, 'request')
    }
  }

  function send (name: string, event: unknown): void {
    const slot = slots.get(name)
    if (slot === undefined || (!slot.open && !slot.closing) || slot.view === null) return
    if (slot.pageReady && !slot.awaitingReply) slot.view.send(OVERLAY_EVENT_CHANNEL, { type: 'event', event })
    // A closing overlay's page that cannot hear yet has nothing to be told: what waits is for the next show.
    else if (slot.open && slot.queued.length < QUEUE_LIMIT) slot.queued.push(event)
  }

  const unregisterTheme = onThemeUpdated(() => {
    for (const slot of slots.values()) slot.view?.refreshBackground()
  })

  return {
    show,
    toggle (name, anchor, payload, pressedAt) {
      const slot = slots.get(name)
      if (slot === undefined) return
      if (slot.open) {
        if (slot.handler?.holdsOnToggle?.() !== true) closeSlot(slot, 'request')
        return
      }
      if (isEchoOfClose(slot.lastBlurCloseAt, pressedAt, Date.now())) return
      show(name, anchor, payload)
    },
    close (name) {
      if (name === undefined) { closePopups(undefined, 'request'); return }
      const slot = slots.get(name)
      if (slot !== undefined) closeSlot(slot, 'request')
    },
    isOpen: (name) => slots.get(name)?.open === true,
    popupOpen: () => openSlots().some((slot) => slot.def.layer === 'popup') || adopted.some((panel) => panel.isOpen()),
    reanchor (name, anchor) {
      const slot = slots.get(name)
      if (slot === undefined || !slot.open || !isAnchor(anchor)) return
      slot.anchor = anchor
      slot.view?.setBounds(boundsFor(slot))
      try { slot.handler?.moved?.() } catch (error) { console.error('[overlay] moved hook failed', error) }
    },
    prewarm (name) {
      const slot = slots.get(name)
      if (slot === undefined || disposed) return
      ensureView(slot)
      armIdle(slot)
    },
    send,
    adopt: (panel, restackPanel) => { adopted.push({ close: () => { panel.close() }, isOpen: () => panel.isOpen?.() === true, restack: restackPanel }) },
    closeOverlays: () => { closeOverlayPopups(undefined, 'request') },
    tabSwitched: () => {
      for (const slot of openSlots()) if (slot.def.closeOn.tabSwitch) closeSlot(slot, 'tab-switch')
      for (const panel of adopted) panel.close()
    },
    navigated: () => { for (const slot of openSlots()) if (slot.def.closeOn.navigation) closeSlot(slot, 'navigation') },
    relayout () {
      for (const slot of openSlots()) {
        if (slot.def.closeOn.layout) closeSlot(slot, 'layout')
        else {
          if (slot.def.height?.fillView === true) slot.height = slot.def.height.max ?? DEFAULT_HEIGHT.max
          slot.view?.setBounds(boundsFor(slot))
          try { slot.handler?.moved?.() } catch (error) { console.error('[overlay] moved hook failed', error) }
        }
      }
      for (const panel of adopted) panel.close()
    },
    restack,
    reshow () {
      // A cover goes last, whatever was shown after it: see README.md's Design notes for why.
      const shown = openSlots().filter((slot) => !slot.attachWhenReady && slot.view !== null)
      const ordered = [...shown.filter((slot) => slot.def.layer !== 'cover'), ...shown.filter((slot) => slot.def.layer === 'cover')]
      for (const slot of ordered) slot.view?.reshow()
      return ordered.map((slot) => slot.def.name)
    },
    dispose () {
      if (disposed) return
      disposed = true
      unregisterTheme()
      for (const slot of openSlots()) closeSlot(slot, 'window-closed')
      for (const panel of adopted) panel.close()
      for (const slot of slots.values()) {
        try { slot.handler?.disposed?.() } catch (error) { console.error('[overlay] disposed hook failed', error) }
      }
      for (const slot of slots.values()) { cancelIdle(slot); cancelStuck(slot); slot.view?.destroy(); slot.view = null }
    }
  }
}
