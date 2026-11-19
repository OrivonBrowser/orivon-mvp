// Watches one tab's web contents for a page that failed to load, and puts the sheet over the tab. Chromium shows a
// failed load as an empty page under the address that failed, so without the sheet nothing says it failed. A page that
// committed and then lost its connection keeps what arrived, if anything, as in Chromium, and gets no sheet. The sheet belongs to that
// failure only: the tab's next navigation, or other web contents taking the tab's place, takes it, or its place in the
// queue, away.
import type { WebContents } from 'electron'
import { isCertError } from '../auth/cert-error-text.js'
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
}

const refusalPayload = (refusal: LoadRefusal | undefined): { refusal?: LoadRefusal } => refusal === undefined ? {} : { refusal }
const relayPayload = (relay: RefusalWord | undefined): { relay?: RefusalWord } => relay === undefined ? {} : { relay }
const bridgePayload = (bridge: BridgeSheetWord | undefined): { bridge?: BridgeSheetWord } => bridge === undefined ? {} : { bridge }

/** Each watched web contents, with what takes its sheet away. */
const watched = new WeakMap<WebContents, () => void>()

/** Other web contents took the tab's place (a first visit let in as an app, a sleeping tab): this one's sheet is about a page the tab no longer shows. */
export function forgetLoadErrors (contents: WebContents): void {
  watched.get(contents)?.()
}

export function watchLoadErrors (contents: WebContents, deps: LoadErrorDeps): void {
  if (watched.has(contents)) return
  let pending: { cancel: () => void } | undefined
  const withdraw = (): void => {
    pending?.cancel()
    pending = undefined
  }
  watched.set(contents, withdraw)
  // Electron emits `did-fail-load` both for a load that failed before its page showed and for a page that showed and then
  // lost its connection; only the first comes straight after `did-fail-provisional-load` for the same address.
  let failedBeforeShowing: string | undefined
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) withdraw()
  })
  contents.on('did-fail-provisional-load', (_event, code, _name, url, isMainFrame) => {
    if (isMainFrame) failedBeforeShowing = code === ERR_ABORTED ? undefined : url
  })
  contents.on('did-fail-load', (_event, code, name, url, isMainFrame) => {
    if (!isMainFrame) return
    const showedNothing = failedBeforeShowing === url
    failedBeforeShowing = undefined
    // A failure that committed no error page (the page before it is still showing) reads another address.
    if (!showedNothing || code === ERR_ABORTED || isCertError(code) || contents.getURL() !== url) return
    const found = deps.findTab(contents)
    if (found === null || deps.claimed?.(contents.id, url, code) === true) return
    if (deps.movesTab?.(found.window.tabs.partitionOf(found.tabId), url, code) === true) return
    withdraw()
    const relay = deps.relay?.(url, code)
    pending = deps.ask({
      window: found.window,
      tabId: found.tabId,
      slot: 'center',
      overlay: LOAD_ERROR_OVERLAY,
      payload: { code, name: isErrorName(name) ? name : '', url, ...refusalPayload(deps.refused?.(contents.id, url)), ...relayPayload(relay), ...bridgePayload(relay === undefined ? deps.bridge?.(contents, url, code) : undefined) },
      closed: () => { pending = undefined }
    })
  })
}
