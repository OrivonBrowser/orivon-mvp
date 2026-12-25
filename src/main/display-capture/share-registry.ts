// The shares that are running: what the indicators list and what Stop ends. A share starts when the display handler
// answers with a source, unconfirmed, and is confirmed when the preload reports that its own call received the stream.
// It ends when its requester's document ends, when a confirmed share's tracks all end, when the preload reports its
// call failed, when the tab it shows closes, or when that tab stops being captured. A tab still captured when the tracks
// are reported ended keeps its share: the report is the page side's word, and Chromium knows. Main cannot see a screen
// or window capture, so the tab's closing and its capture ending do not apply to those. Pure over its dependencies.
import type { WebContents } from 'electron'
import { TICKET_TIMEOUT_MS } from './display-tickets.js'
import type { ActiveShare, DisplayChoice, ShareRegistry } from './types.js'

/** How often a tab share is checked for having stopped being captured. */
export const CAPTURE_POLL_MS = 1000

export interface ShareRegistryDeps {
  now: () => number
  newId: () => string
  /** Calls `ended` once when `contents` loads another document, is destroyed or loses its renderer. Returns the removal. */
  watch: (contents: WebContents, ended: () => void) => () => void
  /** Calls `ended` once when the tab a share shows is destroyed or loses its renderer; loading another document does not end it. */
  watchTab: (contents: WebContents, ended: () => void) => () => void
  /** Whether Chromium is capturing `contents` now; false for a destroyed tab. */
  isBeingCaptured: (contents: WebContents) => boolean
  /** Tells the requester's top frame to stop the tracks it handed out for the share with this nonce. */
  sendStop: (requester: WebContents, nonce: string) => void
  markInUse: (contents: WebContents) => void
  clearInUse: (contents: WebContents) => void
  /** Runs `run` once after `ms`. */
  setTimer: (run: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  /** Runs `tick` every `ms` until the returned stop is called. */
  every: (tick: () => void, ms: number) => () => void
}

export interface ShareStart {
  readonly requester: WebContents
  readonly origin: string
  readonly choice: DisplayChoice
  /** What the page really got: it asked, and the source can carry it. */
  readonly audio: boolean
  readonly nonce: string
}

export interface ShareHost extends ShareRegistry {
  start: (input: ShareStart) => ActiveShare
  /** The preload says its own call for `nonce` received the stream: the share is confirmed. */
  received: (requester: WebContents, nonce: string) => void
  /**
   * The preload says its own call for `nonce` failed. Ends the share when it is unconfirmed and returns true; false when
   * there was none to end (no share started, or the share is confirmed).
   */
  failed: (requester: WebContents, nonce: string) => boolean
  /**
   * The preload says every track it handed out for `nonce` has ended. Only a confirmed share is ended by it, and a tab
   * share only once its tab is not captured any more.
   */
  tracksEnded: (requester: WebContents, nonce: string) => void
  /** The person picked `tab` for the ticket with this nonce; the share has not started. The mark lapses with the ticket. */
  expectCapture: (tab: WebContents, nonce: string) => void
  /** The ticket with this nonce ended without a share. Ignored when the share started or the mark lapsed. */
  cancelExpected: (nonce: string) => void
}

interface Entry {
  readonly share: ActiveShare
  readonly nonce: string
  /** A tab share counts as stopped only after Chromium was seen capturing it. */
  seenCaptured: boolean
  /** Something else was capturing the shown tab when the share started, so its capture says nothing of this share. */
  readonly capturedBefore: boolean
  /** The preload's own call received the stream; until then the share may be a capture the page was handed. */
  confirmed: boolean
  /** Stop was pressed while unconfirmed, when the preload had no tracks to stop: it is sent again on confirming. */
  stopRequested: boolean
  readonly unwatch: Array<() => void>
}

export function createShareRegistry (deps: ShareRegistryDeps): ShareHost {
  const entries = new Map<string, Entry>()
  const expected = new Map<string, { readonly tab: WebContents, readonly timer: unknown }>()
  const listeners = new Set<() => void>()
  let stopPolling: (() => void) | undefined

  const changed = (): void => {
    for (const listener of [...listeners]) {
      try { listener() } catch (error) { console.error('[share-registry] a listener failed:', error) }
    }
  }

  /** Drops the expectation for `nonce`; true when there was one. */
  function clearExpected (nonce: string): boolean {
    const found = expected.get(nonce)
    if (found === undefined) return false
    expected.delete(nonce)
    deps.clearTimer(found.timer)
    return true
  }

  function end (id: string): void {
    const entry = entries.get(id)
    if (entry === undefined) return
    entries.delete(id)
    for (const unwatch of entry.unwatch) unwatch()
    const requester = entry.share.requester
    if (![...entries.values()].some((other) => other.share.requester === requester)) deps.clearInUse(requester)
    if (![...entries.values()].some((other) => other.share.captured !== undefined)) { stopPolling?.(); stopPolling = undefined }
    changed()
  }

  function poll (): void {
    for (const [id, entry] of [...entries]) {
      const captured = entry.share.captured
      if (captured === undefined) continue
      if (deps.isBeingCaptured(captured)) entry.seenCaptured = true
      else if (entry.seenCaptured) end(id)
    }
  }

  return {
    list: () => [...entries.values()].map((entry) => entry.share),
    forRequester: (contents) => [...entries.values()].filter((entry) => entry.share.requester === contents).map((entry) => entry.share),
    forCaptured: (contents) => [...entries.values()].filter((entry) => entry.share.captured === contents).map((entry) => entry.share),
    capturePending: (contents) => [...expected.values()].some((entry) => entry.tab === contents),
    expectCapture (tab, nonce) {
      clearExpected(nonce)
      expected.set(nonce, { tab, timer: deps.setTimer(() => { if (clearExpected(nonce)) changed() }, TICKET_TIMEOUT_MS) })
    },
    cancelExpected (nonce) {
      if (clearExpected(nonce)) changed()
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    stop (id) {
      const entry = entries.get(id)
      if (entry === undefined) return
      if (!entry.confirmed) entry.stopRequested = true
      deps.sendStop(entry.share.requester, entry.nonce)
    },

    start ({ requester, origin, choice, audio, nonce }) {
      clearExpected(nonce)
      const id = deps.newId()
      const share: ActiveShare = {
        id, requester, origin, kind: choice.kind, label: choice.label, audio, startedAt: deps.now(),
        ...(choice.kind === 'tab' ? { captured: choice.tab } : {})
      }
      const { captured } = share
      const capturedBefore = captured !== undefined && deps.isBeingCaptured(captured) &&
        ![...entries.values()].some((other) => other.share.captured === captured)
      const entry: Entry = { share, nonce, seenCaptured: false, capturedBefore, confirmed: false, stopRequested: false, unwatch: [] }
      entries.set(id, entry)
      entry.unwatch.push(deps.watch(requester, () => { end(id) }))
      if (share.captured !== undefined) {
        entry.unwatch.push(deps.watchTab(share.captured, () => { end(id) }))
        stopPolling ??= deps.every(poll, CAPTURE_POLL_MS)
      }
      deps.markInUse(requester)
      changed()
      return share
    },

    received (requester, nonce) {
      for (const entry of entries.values()) {
        if (entry.share.requester !== requester || entry.nonce !== nonce || entry.confirmed) continue
        entry.confirmed = true
        if (entry.stopRequested) deps.sendStop(requester, nonce)
      }
    },

    failed (requester, nonce) {
      let ended = false
      for (const [id, entry] of [...entries]) {
        if (entry.share.requester !== requester || entry.nonce !== nonce || entry.confirmed) continue
        end(id)
        ended = true
      }
      return ended
    },

    tracksEnded (requester, nonce) {
      for (const [id, entry] of [...entries]) {
        if (entry.share.requester !== requester || entry.nonce !== nonce || !entry.confirmed) continue
        const captured = entry.share.captured
        // The poll ends it when the capture does.
        if (captured !== undefined && !entry.capturedBefore && deps.isBeingCaptured(captured)) entry.seenCaptured = true
        else end(id)
      }
    }
  }
}
