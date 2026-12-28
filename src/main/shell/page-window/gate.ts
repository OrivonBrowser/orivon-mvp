// A registered app's page calling window.open with window features: the browser asks before the page is shown in a
// window of its own. The page Chromium made is held out of sight and unloaded meanwhile (./held-guard.ts), so
// `window.open` answers at once with a window the app can talk to. Types only from Electron, so it is unit tested without a window.
import type { HandlerDetails, LoadURLOptions, WebContents, WebContentsView, WebPreferences, WindowOpenHandlerResponse, BrowserWindowConstructorOptions } from 'electron'
import { originFromUrl } from '../../../broker/policy/origin.js'
import type { AskQuestion } from '../question/ask-question.js'
import type { QuestionSpec } from '../question/question-spec.js'
import { guardHeldPage, type HeldGuard } from './held-guard.js'
import { QuestionLine } from './line.js'
import { noteOpenedByPage } from '../opened-by-page.js'
import { onDocumentReplaced } from '../../../broker/transport/page-leaving.js'
import { loadForPage } from '../page-started-load.js'

export const NEW_WINDOW_QUESTION: QuestionSpec = {
  kind: 'confirm',
  message: 'This Web3site wants to open a page in a new Window',
  buttons: ['Open', 'Refuse'],
  cancelId: 1,
  guarded: [0]
}

/** What goes into the new window: the page held for it, or an address it loads once allowed. */
export type PageWindowContent =
  | { readonly view: WebContentsView, readonly partition: string | undefined, readonly url: string }
  | { readonly url: string, readonly loadOptions: LoadURLOptions | undefined, readonly openedBy?: string }

export interface GateRequest {
  readonly details: HandlerDetails
  readonly from: { readonly url: string, readonly partition: string | undefined }
  readonly loadOptions: LoadURLOptions | undefined
  /** Whether `url` opened by this call would be a popup in the opener's own session, as an ordinary tab's popup is. */
  readonly fits: (url: string) => boolean
  readonly webPreferences: WebPreferences
  /** The per-tab and per-process count of new windows; counting this one. */
  readonly limit: () => boolean
  /** Told of a page that becomes a tab with no question asked, which counts as any tab a page opens by itself does (`pageOpenedTabs`, ../popups.ts). */
  readonly tabOpened?: (page: WebContents) => void
}

export interface GateDeps {
  readonly opener: WebContents
  /** Whether the opener's origin is a registered app's and this browser may open it a window. */
  readonly applies: (openerUrl: string) => boolean
  readonly ask: AskQuestion
  readonly makeView: (options: BrowserWindowConstructorOptions & { webContents?: WebContents }) => WebContentsView
  readonly openWindow: (content: PageWindowContent, features: string) => void
  /** A held page that turns out to be no window of the app's own page: it is a tab, as any popup is. */
  readonly asTab: (view: WebContentsView, partition: string | undefined, url: string) => void
}

/** The address an iframe's open names as its referrer is not the tab's; a page that sends none is taken as the tab's. */
function fromOtherOrigin (details: HandlerDetails, openerUrl: string): boolean {
  const referrer = details.referrer?.url ?? ''
  return referrer !== '' && originFromUrl(referrer) !== originFromUrl(openerUrl)
}

/** Whether loading `url` would fetch or run something: every address but the empty document and the opener's own blob. */
function isLoadable (url: string): boolean {
  return !url.startsWith('blob:') && originFromUrl(url) !== null
}

/** Keeps `guest` on its first, empty document: it stays the window the opener holds, with nothing loaded into it.
 * `wanted` is the address it was last sent to meanwhile; `stopHolding` lets it load again. */
function holdLoad (guest: WebContents, first: string): { wanted: () => string | undefined, stopHolding: () => void } {
  let wanted = isLoadable(first) ? first : undefined
  let holding = true
  const stop = (): void => { setImmediate(() => { if (holding && !guest.isDestroyed()) guest.stop() }) }
  const onStart = (event: { readonly url: string, readonly isMainFrame: boolean, readonly isSameDocument: boolean }): void => {
    if (!event.isMainFrame || event.isSameDocument || !isLoadable(event.url)) return
    wanted = event.url
    stop()
  }
  guest.on('did-start-navigation', onStart)
  if (wanted !== undefined) stop()
  return { wanted: () => wanted, stopHolding: () => { holding = false; guest.removeListener('did-start-navigation', onStart) } }
}

/** Whether the frame that opened `guest` is the tab's main frame. A link the page has cut reads as the tab's, which asks. */
function openedByFrame (guest: WebContents, opener: WebContents): boolean {
  const frame = guest.opener
  if (frame === null || frame === undefined) return true
  return frame.processId === opener.mainFrame.processId && frame.routingId === opener.mainFrame.routingId
}

/** One per opener tab: its line of questions ends when the page moves on or the tab closes. */
export function createAppWindowGate (deps: GateDeps): (request: GateRequest) => WindowOpenHandlerResponse | undefined {
  const line = new QuestionLine()
  let watching = false
  const watch = (): void => {
    if (watching) return
    watching = true
    onDocumentReplaced(deps.opener, () => { line.end() })
    deps.opener.once('destroyed', () => { line.end() })
  }
  const ask = async (signal: AbortSignal): Promise<boolean> =>
    (await deps.ask({ contents: deps.opener }, NEW_WINDOW_QUESTION, { signal })).response === 0

  return (request) => {
    const { details, from, fits } = request
    if (details.disposition !== 'new-window' || details.features.trim() === '') return undefined
    if (!deps.applies(from.url) || fromOtherOrigin(details, from.url)) return undefined
    watch()
    if (!line.hasRoom() || !request.limit()) return { action: 'deny' }

    if (!fits(details.url)) {
      line.add({ ask, allow: () => { deps.openWindow({ url: details.url, loadOptions: request.loadOptions, openedBy: from.url }, details.features) }, refuse: () => {} })
      return { action: 'deny' }
    }
    return {
      action: 'allow',
      outlivesOpener: true,
      overrideBrowserWindowOptions: { webPreferences: request.webPreferences },
      createWindow: (options) => {
        const view = deps.makeView(options)
        const guest = view.webContents
        noteOpenedByPage(guest)
        const held: HeldGuard = guardHeldPage(guest, fits)
        const loading = holdLoad(guest, details.url)
        /** Gives the page back, wired by `place`, then loads what it was sent to. */
        const letGo = (place: () => void): void => {
          const wanted = loading.wanted()
          loading.stopHolding()
          held.release()
          place()
          if (wanted === undefined || guest.isDestroyed()) return
          void guest.loadURL(wanted, wanted === details.url ? request.loadOptions : undefined).catch((error: unknown) => { console.error('[shell] loading an allowed window failed:', error) })
          // The page sent its window there; holding it made the load the browser's.
          loadForPage(guest, from.url, wanted)
        }
        // Chromium may name the opener only after this call returns.
        setImmediate(() => {
          if (guest.isDestroyed()) return
          if (!openedByFrame(guest, deps.opener)) { letGo(() => { deps.asTab(view, from.partition, details.url) }); request.tabOpened?.(guest); return }
          const close = (): void => { if (!guest.isDestroyed()) guest.close() }
          const drop = line.add({
            ask,
            allow: () => {
              if (guest.isDestroyed()) return
              const wanted = loading.wanted()
              // The opener may have sent it elsewhere meanwhile: an address that is no popup of this session loads afresh.
              if (wanted !== undefined && !fits(wanted)) { close(); deps.openWindow({ url: wanted, loadOptions: undefined, openedBy: from.url }, details.features); return }
              letGo(() => { deps.openWindow({ view, partition: from.partition, url: wanted ?? details.url }, details.features) })
            },
            refuse: close
          })
          if (drop !== undefined) guest.once('destroyed', drop)
        })
        return guest
      }
    }
  }
}
