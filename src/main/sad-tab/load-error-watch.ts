// Watches one tab's web contents for a page that failed to load, and puts the sheet over the tab. Chromium shows a
// failed load as an empty page under the address that failed, so without the sheet nothing says it failed. A page that
// committed and then lost its connection keeps what arrived, if anything, as in Chromium, and gets no sheet. The sheet
// belongs to that failure: a navigation Orivon did not start, or other web contents taking the tab's place, takes it,
// or its place in the queue, away. A load the network failed, or one cancelled because Orivon could not tell yet, is
// made again in the same tab (auto-reload.ts), and the sheet stays until the page comes.
import type { WebContents } from 'electron'
import { isCertError } from '../auth/cert-error-text.js'
import { ERR_NETWORK_CHANGED, Reloads, type ReloadWait } from './auto-reload.js'
import type { requestSlot } from '../overlays/tab-slots.js'
import type { LoadRefusal } from '../route/load-refusals.js'
import type { BridgeSheetWord } from '../route/bridge/bridge-sheet.js'
import type { RefusalWord } from '../route/name-relay/relay-failures.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { isErrorName } from './load-error-text.js'

export const LOAD_ERROR_OVERLAY = 'load-error'

/** A navigation cancelled by a newer one, by the person, or because it became a download: the page did not fail. */
const ERR_ABORTED = -3

export interface LoadErrorDeps {
  readonly findTab: (contents: WebContents) => { window: ShellWindow, tabId: string } | null
  readonly ask: typeof requestSlot
  /** Another sheet explains this failure (HTTPS-only upgraded the address and the upgrade failed), so this one stays out. */
  readonly claimed?: (contentsId: number, url: string, code: number) => boolean
  /** Why Orivon cancelled this load before sending it (a name under a found domain in a session that is not on the carrier it was found for, a name the verifier serves that the system's proxy would see), which the sheet then says; undefined for any other failure. */
  readonly refused?: (contentsId: number, url: string) => LoadRefusal | undefined
  /** Why the name relay did not carry the secure connection this failed load was for, as one of its words, when it noted one: Chromium names such a failure a tunnel that did not connect, and the sheet says the switch is why. */
  readonly relay?: (url: string, code: number) => RefusalWord | undefined
  /** Why the bridge did not carry the connection this failed load was for, when the tab's session is set to the bridge: Chromium names that failure a tunnel that did not connect, though the session has no tunnel. */
  readonly bridge?: (contents: WebContents, url: string, code: number) => BridgeSheetWord | undefined
  /** The tab is about to move to another session and load this address there, so the failure is not the page's last word. Asked with the partition the tab is in now. */
  readonly movesTab?: (partition: string | undefined, url: string, code: number) => boolean
  /** Calls `listener` whenever Orivon can tell what it could not before (the system's proxy settings); returns the call that removes it. */
  readonly whenTold?: (listener: () => void) => () => void
  /** Calls `listener` whenever the computer comes back online or wakes with a network; returns the call that removes it. */
  readonly whenOnline?: (listener: () => void) => () => void
  readonly online?: () => boolean
  /** The method of the failed request; a load is made again only when it was `GET`. */
  readonly method?: (contents: WebContents, url: string) => string | undefined
}

const refusalPayload = (refusal: LoadRefusal | undefined): { refusal?: LoadRefusal } => refusal === undefined ? {} : { refusal }
const relayPayload = (relay: RefusalWord | undefined): { relay?: RefusalWord } => relay === undefined ? {} : { relay }
const bridgePayload = (bridge: BridgeSheetWord | undefined): { bridge?: BridgeSheetWord } => bridge === undefined ? {} : { bridge }

/** Each watched web contents, with what takes its sheet away and what its being shown again does. */
const watched = new WeakMap<WebContents, { forget: () => void, shown: () => void }>()

/** Other web contents took the tab's place (a first visit let in as an app, a sleeping tab): this one's sheet is about a page the tab no longer shows. */
export function forgetLoadErrors (contents: WebContents): void {
  watched.get(contents)?.forget()
}

/** The tab is the one shown again, so a reload that came due while it was not is made now. */
export function loadErrorsShown (contents: WebContents): void {
  watched.get(contents)?.shown()
}

interface Sheet {
  readonly window: ShellWindow
  readonly tabId: string
  readonly payload: Record<string, unknown>
}

export function watchLoadErrors (contents: WebContents, deps: LoadErrorDeps): void {
  if (watched.has(contents)) return
  let pending: { cancel: () => void } | undefined
  let sheet: Sheet | undefined
  const waits: Array<() => void> = []
  /** A reload that came due while the tab was not the one shown. */
  let held: (() => void) | undefined
  const reloads = new Reloads()
  /** A reload of ours has been asked for and its navigation has not started yet. */
  let asked = false
  /** The navigation under way is a reload of ours. */
  let ours = false
  let failedSinceStart = false
  const stopWaiting = (): void => {
    held = undefined
    for (const stop of waits.splice(0)) stop()
  }
  const withdraw = (): void => {
    stopWaiting()
    ours = asked = false
    sheet = undefined
    pending?.cancel()
    pending = undefined
  }
  const say = (next: Sheet): void => {
    if (pending !== undefined && sheet !== undefined && sheet.tabId === next.tabId && sheet.window === next.window && JSON.stringify(sheet.payload) === JSON.stringify(next.payload)) return
    pending?.cancel()
    sheet = next
    pending = deps.ask({ ...next, slot: 'center', overlay: LOAD_ERROR_OVERLAY, closed: () => { pending = undefined } })
  }
  const loadAgain = (url: string, code: number, wait: ReloadWait): void => {
    const go = (): void => {
      if (contents.isDestroyed() || contents.getURL() !== url) return
      // Asked again: the tab may have moved to another window meanwhile.
      const now = deps.findTab(contents)
      if (now === null) return
      if (wait !== 'told') {
        // Offline, `whenOnline` calls again.
        if (deps.online?.() === false) return
        // A network or server that is not there is tried only where the person is looking.
        if (code !== ERR_NETWORK_CHANGED && now.window.tabs.getState().activeTabId !== now.tabId) { held = go; return }
      }
      stopWaiting()
      reloads.made(code, wait)
      asked = true
      console.info(`[load-error] loading again by itself after network error ${String(code)}`)
      now.window.tabs.reload(now.tabId)
    }
    if (wait === 'told') {
      const stop = deps.whenTold?.(go)
      if (stop !== undefined) waits.push(stop)
      return
    }
    const timer = setTimeout(go, wait)
    waits.push(() => { clearTimeout(timer) })
    const stop = deps.whenOnline?.(go)
    if (stop !== undefined) waits.push(stop)
  }
  watched.set(contents, { forget: withdraw, shown: () => { held?.() } })
  contents.once('destroyed', withdraw)
  // Electron emits `did-fail-load` both for a load that failed before its page showed and for a page that showed and then
  // lost its connection; only the first comes straight after `did-fail-provisional-load` for the same address.
  let failedBeforeShowing: string | undefined
  contents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    failedSinceStart = false
    if (asked) {
      asked = false
      ours = true
      return
    }
    reloads.reset()
    withdraw()
  })
  contents.on('did-navigate', () => {
    if (ours && !failedSinceStart) {
      reloads.reset()
      withdraw()
    }
  })
  contents.on('did-fail-provisional-load', (_event, code, _name, url, isMainFrame) => {
    if (!isMainFrame) return
    failedSinceStart = true
    failedBeforeShowing = code === ERR_ABORTED ? undefined : url
    // The person stopped a reload of ours: no more of them, and the sheet no longer says there will be.
    if (code === ERR_ABORTED && ours && sheet !== undefined) {
      ours = false
      stopWaiting()
      say({ ...sheet, payload: { ...sheet.payload, again: false } })
    }
  })
  contents.on('did-fail-load', (_event, code, name, url, isMainFrame) => {
    if (!isMainFrame) return
    const showedNothing = failedBeforeShowing === url
    failedBeforeShowing = undefined
    // A failure that committed no error page (the page before it is still showing) reads another address.
    if (!showedNothing || code === ERR_ABORTED) return
    ours = false
    if (isCertError(code) || contents.getURL() !== url) { withdraw(); return }
    const found = deps.findTab(contents)
    if (found === null || deps.claimed?.(contents.id, url, code) === true) { withdraw(); return }
    if (deps.movesTab?.(found.window.tabs.partitionOf(found.tabId), url, code) === true) { withdraw(); return }
    stopWaiting()
    const refusal = deps.refused?.(contents.id, url)
    let wait = reloads.plan(url, code, refusal)
    // A refused load was never sent, so nothing can be sent twice.
    if (wait !== 'told' && wait !== undefined && deps.method?.(contents, url) !== 'GET') wait = undefined
    const relay = deps.relay?.(url, code)
    say({
      window: found.window,
      tabId: found.tabId,
      payload: { code, name: isErrorName(name) ? name : '', url, ...refusalPayload(refusal), ...relayPayload(relay), ...bridgePayload(relay === undefined ? deps.bridge?.(contents, url, code) : undefined), ...(typeof wait === 'number' ? { again: true } : {}) }
    })
    if (wait !== undefined) loadAgain(url, code, wait)
  })
}
