// The views that show the widgets a page places. Each placement is a `WebContentsView` of the widget's own site, in the session
// that site has in the placing tab (its tunnel choice included) and with the preload every website gets, laid over that tab: kept inside the tab's area, moved
// when the page reports a new position (it scrolls), and stacked directly above the tab's page, so the question panel and the
// sheets, which sit above the pages, stay above it. A placement ends with the page that made it.
import { onDocumentReplaced } from '../../broker/transport/page-leaving.js'
import { join } from 'node:path'
import type { BaseWindow, View, WebContents, WebContentsView } from 'electron'
import { fail } from '../../broker/errors.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { ShellWindow, WindowRegistry } from '../shell/window-registry.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import { attachShown } from '../shell/attach-view.js'
import { releaseOriginDocument, trackDocumentOrigin } from '../shell/tab-origin-liveness.js'
import { noteTabVisit } from '../shell/tab-tunnel-facts.js'
import { appTabArgsFor, makeTabView, partitionForTab } from '../shell/tab-view.js'
import type { AddedWidget } from './widget-entries.js'
import { widgetUrl } from './widget-entries.js'
import { PlacementBook, clampToArea, inWindow, meetsMinimum, samePage, showsEnough } from './widget-placement.js'
import type { Placement, Rect, WidgetPlacer } from './widget-placement.js'
import { markWidgetPage, refuseWidgetDialogs } from './widget-pages.js'
import { isWebContentReady, webContentReady } from '../startup/web-ready.js'

/** A page that moves, resizes or changes tab settles within this long; the check below catches what no event announced. */
const BACKSTOP_MS = 500

export interface WidgetHostDeps {
  readonly windows: Pick<WindowRegistry, 'findTab'>
  readonly broker: () => Broker | undefined
  /** The widgets that can show in this window now. */
  readonly widgets: () => readonly AddedWidget[]
  /** Called after every change to the registry. Returns the removal. */
  readonly onWidgetsChanged: (listener: () => void) => () => void
}

export interface WidgetHost extends WidgetPlacer {
  /** Ends every placement the tab holds and closes their views. */
  end: (owner: WebContents) => void
  dispose: () => void
}

interface Watched {
  window: ShellWindow | undefined
  /** What listens to `window`, taken away when the tab moves to another. */
  stopWindow: (() => void) | undefined
  unwatch: Array<() => void>
  pending: ReturnType<typeof setTimeout> | undefined
}

const isContents = (value: unknown): value is WebContents => typeof value === 'object' && value !== null && typeof (value as Partial<WebContents>).isDestroyed === 'function' && typeof (value as Partial<WebContents>).getURL === 'function'

/** Refuses every popup and every navigation of the main frame that leaves the widget's page. */
function keepOnPage (contents: WebContents, url: string): void {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const refuse = (event: { readonly url: string, preventDefault: () => void }): void => {
    if (!samePage(event.url, url)) event.preventDefault()
  }
  contents.on('will-navigate', refuse)
  contents.on('will-redirect', refuse)
  contents.on('will-frame-navigate', (event) => { if (event.isMainFrame) refuse(event) })
}

export function createWidgetHost (deps: WidgetHostDeps): WidgetHost {
  const appPreload = join(import.meta.dirname, '../preload/app.js')
  const book = new PlacementBook<WebContents>()
  const views = new Map<string, WebContentsView>()
  /** The tunnel choice of the owner's tab each view was made under: a view follows its tab, so a view made under another choice is made again. */
  const choices = new Map<string, TabTunnelChoice | undefined>()
  const parents = new WeakMap<View, View>()
  const watched = new Map<WebContents, Watched>()
  let backstop: ReturnType<typeof setInterval> | undefined

  function detach (view: View): void {
    const parent = parents.get(view)
    parents.delete(view)
    try {
      parent?.removeChildView(view)
    } catch {
      // The window closed with the view in it: there is nothing left to take it out of.
    }
  }

  function close (placement: Placement<WebContents>): void {
    choices.delete(placement.handle)
    book.remove(placement.owner, placement.handle)
    release(placement.handle)
  }

  /** Takes the view of a placement out of the window and closes its page. */
  function release (handle: string): void {
    const view = views.get(handle)
    views.delete(handle)
    if (view === undefined) return
    detach(view)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }

  function end (owner: WebContents): void {
    for (const placement of book.of(owner)) close(placement)
    const state = watched.get(owner)
    watched.delete(owner)
    state?.stopWindow?.()
    for (const stop of state?.unwatch ?? []) stop()
    clearTimeout(state?.pending)
    if (watched.size === 0 && backstop !== undefined) {
      clearInterval(backstop)
      backstop = undefined
    }
  }

  /** Puts the owner's placements where they belong: above its page, inside its area, or off the window while the page is not in front. */
  function sync (owner: WebContents): void {
    if (owner.isDestroyed()) {
      end(owner)
      return
    }
    const live = new Map(deps.widgets().map((added) => [added.id, added]))
    for (const placement of book.of(owner)) if (!live.has(placement.widgetId)) close(placement)
    const found = deps.windows.findTab(owner)
    if (found === null) {
      end(owner)
      return
    }
    follow(owner, found.window)
    const choice = found.window.tabs.record(found.tabId)?.tunnelChoice
    // A widget is a page of the web, so it is made only once web pages may load (startup/web-ready.ts): before that its site's
    // session may not be routed yet, nor an installed site served from its pin. A placement made earlier gets its page here.
    if (isWebContentReady()) {
      for (const placement of book.of(owner)) {
        if (!views.has(placement.handle) || choices.get(placement.handle) !== choice) remake(placement, live.get(placement.widgetId), choice)
      }
    }
    const tabView = found.window.tabs.record(found.tabId)?.view
    const parent = found.window.window.contentView
    const area = tabView !== undefined && parent.children.includes(tabView) && tabView.getVisible() ? tabView.getBounds() : null
    let slot = tabView === undefined ? 0 : parent.children.indexOf(tabView) + 1
    for (const placement of book.of(owner)) {
      const view = views.get(placement.handle)
      if (view === undefined) continue
      const zoom = owner.getZoomFactor()
      const asked = area === null ? null : inWindow(placement.rect, area, zoom)
      const clipped = area === null || asked === null ? null : clampToArea(asked, area)
      const added = live.get(placement.widgetId)
      // A page that places a widget mostly outside its area would leave a sliver of another site's page under the pointer, below what the widget needs.
      if (clipped === null || asked === null || (added !== undefined && !showsEnough(clipped, added.widget, zoom))) {
        detach(view)
        continue
      }
      view.setBounds(clipped)
      if (parent.children[slot] !== view) {
        detach(view)
        // Whatever is on screen over this place (the question panel, a popover) is shown again, which a view put below a page that is drawn needs.
        attachShown(parent, view, slot, parent.children.slice(slot))
        parents.set(view, parent)
      }
      slot += 1
    }
  }

  function syncSoon (owner: WebContents): void {
    const state = watched.get(owner)
    if (state === undefined || state.pending !== undefined) return
    state.pending = setTimeout(() => {
      state.pending = undefined
      sync(owner)
    }, 0)
  }

  /** Listens for what moves the owner's area: its window's tabs and size. Done again when the tab moves to another window. */
  function follow (owner: WebContents, window: ShellWindow): void {
    const state = watched.get(owner)
    if (state === undefined || state.window === window) return
    state.stopWindow?.()
    state.window = window
    const base: BaseWindow = window.window
    const change = (): void => { syncSoon(owner) }
    const stopTabs = window.tabs.onStateChange(change)
    base.on('resize', change)
    state.stopWindow = () => {
      stopTabs()
      if (!base.isDestroyed()) base.off('resize', change)
    }
  }

  function watch (owner: WebContents): void {
    if (watched.has(owner)) return
    const state: Watched = { window: undefined, stopWindow: undefined, unwatch: [], pending: undefined }
    watched.set(owner, state)
    // A new page in the tab ends what the old one placed once it commits: a navigation that never commits (a download, a 204, Stop)
    // leaves the old page on screen, and its widgets with it. A move inside the page does not fire this event.
    const left = (): void => { end(owner) }
    const gone = (): void => { end(owner) }
    const unwatch = onDocumentReplaced(owner, left)
    owner.once('destroyed', gone)
    state.unwatch.push(() => { unwatch(); owner.off('destroyed', gone) })
    backstop ??= setInterval(() => { for (const each of watched.keys()) sync(each) }, BACKSTOP_MS)
    backstop.unref()
  }

  /** The widget's page in the session its site has in a tab with `choice`: the tunnel the tab promises holds for the widget too. */
  function makeView (url: string, choice: TabTunnelChoice | undefined): WebContentsView {
    const partition = partitionForTab(url, choice)
    const view = makeTabView(appPreload, partition, appTabArgsFor(url, deps.broker()), { target: url, noDialogs: true })
    markWidgetPage(view.webContents)
    refuseWidgetDialogs(view.webContents)
    noteTabVisit({ tunnelChoice: choice, partition }, url)
    keepOnPage(view.webContents, url)
    countAsPage(view.webContents)
    void view.webContents.loadURL(url).catch((error: unknown) => { console.warn('[widgets] a widget did not load:', error) })
    return view
  }

  /** A widget is an open page of its site: the site's connections and files stay while one shows, and end with the last. */
  function countAsPage (contents: WebContents): void {
    contents.on('did-navigate', (_event, navigated: string) => { trackDocumentOrigin(contents, navigated, deps.broker(), false) })
    contents.on('destroyed', () => { releaseOriginDocument(contents, deps.broker()) })
  }

  /** Makes the placement's page again under the choice its tab has now, which a tab that keeps its view (the new tab) does not do by itself. */
  function remake (placement: Placement<WebContents>, added: AddedWidget | undefined, choice: TabTunnelChoice | undefined): void {
    const url = added === undefined ? null : widgetUrl(added)
    if (url === null) {
      close(placement)
      return
    }
    release(placement.handle)
    try {
      views.set(placement.handle, makeView(url, choice))
      choices.set(placement.handle, choice)
    } catch (error) {
      console.warn('[widgets] a widget could not follow its tab\'s tunnel:', error)
      close(placement)
    }
  }

  const stopRegistry = deps.onWidgetsChanged(() => { for (const owner of watched.keys()) syncSoon(owner) })

  const ownerOf = (value: unknown): WebContents => {
    if (!isContents(value)) throw fail('denied', 'this call is not allowed')
    return value
  }

  return {
    place (value, added, rect) {
      const owner = ownerOf(value)
      const url = widgetUrl(added)
      const found = deps.windows.findTab(owner)
      if (url === null || found === null) throw fail('unavailable', 'no provider can answer this call now')
      const choice = found.window.tabs.record(found.tabId)?.tunnelChoice
      const placement = book.place(owner, added.id, rect)
      if (placement === null) throw fail('limit', 'too many widgets in this page')
      if (isWebContentReady()) {
        try {
          views.set(placement.handle, makeView(url, choice))
          choices.set(placement.handle, choice)
        } catch (error) {
          book.remove(owner, placement.handle)
          throw error
        }
      } else {
        void webContentReady().then(() => { if (watched.has(owner)) sync(owner) }).catch((error: unknown) => { console.warn('[widgets] a widget placed during the start was not made:', error) })
      }
      watch(owner)
      sync(owner)
      return placement.handle
    },
    move (value, handle, rect) {
      const owner = ownerOf(value)
      const placement = book.find(owner, handle)
      if (placement === undefined) return false
      const added = deps.widgets().find((candidate) => candidate.id === placement.widgetId)
      if (added !== undefined && !meetsMinimum(rect, added.widget)) throw fail('invalid', 'the widget needs more room than that')
      book.move(owner, handle, rect)
      sync(owner)
      return true
    },
    remove (value, handle) {
      const owner = ownerOf(value)
      const placement = book.find(owner, handle)
      if (placement === undefined) return false
      close(placement)
      if (book.of(owner).length === 0) end(owner)
      else sync(owner)
      return true
    },
    end,
    dispose () {
      stopRegistry()
      for (const owner of [...watched.keys()]) end(owner)
    }
  }
}
