import { contextBridge, ipcRenderer } from 'electron'
import type { Bookmark } from '../main/browsing/bookmarks.js'
import { NEWTAB_BACKGROUND_CHANGED_CHANNEL, NEWTAB_BRIGHTNESS_CHANGED_CHANNEL, NEWTAB_COMMAND_CHANNEL, NEWTAB_FEATURED_CHANGED_CHANNEL, NEWTAB_SEARCH_CHANGED_CHANNEL, NEWTAB_UPDATE_CHANGED_CHANNEL, NEWTAB_WIDGETS_CHANGED_CHANNEL } from '../main/channels.js'
import type { NewTabCommand } from '../main/newtab/newtab-ipc.js'
import { exposeOrdinaryTabSurface } from './ordinary-tab.js'
import { inMainFrame } from './frame.js'
import { installPageDialogs } from './page-dialogs.js'

// Loaded ONLY for a genuinely fresh tab (src/main/tabs.ts's createTab(),
// `url === undefined`) -- the dashboard's own page (src/renderer/newtab/).
// Privileged in a narrow way (read-only bookmark access, navigate-this-
// tab-only) -- but unlike the chrome view, a dashboard TAB is an
// ordinary, navigable tab the user can leave freely, and preload cannot
// be un-set if that happens (it is fixed at WebContentsView creation).
//
// So this checks `location.href` against the EXPECTED dashboard URL --
// passed in at tab creation via `webPreferences.additionalArguments`,
// since the URL differs between dev and a built app and isn't a
// compile-time constant this file could just hardcode -- BEFORE
// exposing anything privileged. If this script runs again for whatever
// page the user navigated to instead, it exposes nothing beyond
// ./ordinary-tab.ts's exposeOrdinaryTabSurface() -- the SAME surface
// preload/app.ts gives every ordinary tab, not a second, easily-
// forgotten copy of it.
//
// This is one of TWO independent checks, not the only one:
// src/main/newtab/newtab-ipc.ts re-verifies the SAME thing, from the
// authoritative main-process side, on every single call. Neither layer
// trusts the other.
const ARG_PREFIX = '--orivon-newtab-url='
const expectedUrl = process.argv.find((arg) => arg.startsWith(ARG_PREFIX))?.slice(ARG_PREFIX.length)

// The page's `prompt` is asked in the browser's panel (./page-dialogs.ts).
installPageDialogs()

const topFrame = inMainFrame()

if (topFrame && expectedUrl !== undefined && location.href === expectedUrl) {
  function send (command: NewTabCommand): void {
    void ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, command)
  }

  contextBridge.exposeInMainWorld('orivonNewTab', {
    /** This profile's featured apps as the person arranged them (src/main/newtab/featured-store.ts); the page checks the shape. */
    getFeatured: async (): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'getFeatured' }),
    onFeaturedChanged: (listener: () => void): void => { ipcRenderer.on(NEWTAB_FEATURED_CHANGED_CHANNEL, () => { listener() }) },
    /** Keeps the dock, the Home grid and the hidden apps as they are now; main checks the shape. */
    arrangeFeatured: (arrangement: unknown): void => { send({ type: 'arrangeFeatured', arrangement }) },
    /** What this profile's new tab draws behind the page: the Orivon picture, nothing, or the bytes of the person's own (src/main/newtab/background-store.ts); the page checks the shape. */
    getBackground: async (): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'getBackground' }),
    onBackgroundChanged: (listener: () => void): void => { ipcRenderer.on(NEWTAB_BACKGROUND_CHANGED_CHANNEL, () => { listener() }) },
    /** How bright the page draws that picture, in percent (the `appearance.newTabBrightness` setting); the page checks the shape. */
    getBrightness: async (): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'getBrightness' }),
    onBrightnessChanged: (listener: () => void): void => { ipcRenderer.on(NEWTAB_BRIGHTNESS_CHANGED_CHANNEL, () => { listener() }) },
    /** The newer Orivon release on offer, as `{ latest, current }`, or null for none (src/main/self-update/update-pill.ts); the page checks the shape. */
    getUpdate: async (): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'getUpdate' }),
    onUpdateChanged: (listener: () => void): void => { ipcRenderer.on(NEWTAB_UPDATE_CHANGED_CHANNEL, () => { listener() }) },
    /** The update button's press: main asks about the release on offer in this window. It takes no argument, so the page names no release. */
    askUpdate: (): void => { send({ type: 'askUpdate' }) },
    /** The mode a search is made in and the engine of each mode, as `{ mode, web3, web2 }` (src/main/newtab/newtab-search.ts); the page checks the shape. */
    getSearch: async (): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'getSearch' }),
    onSearchChanged: (listener: () => void): void => { ipcRenderer.on(NEWTAB_SEARCH_CHANGED_CHANNEL, () => { listener() }) },
    /** Puts searches in the other mode, for the whole browser. It takes no argument, so the page names no engine. */
    toggleSearchMode: (): void => { send({ type: 'toggleSearchMode' }) },
    getBookmarks: async (): Promise<Bookmark[]> => {
      const result: unknown = await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'getBookmarks' })
      return Array.isArray(result) ? result as Bookmark[] : []
    },
    /** Navigates THIS tab -- used for both the search box and clicking a
     * bookmark tile. Reuses the same omnibox-parsing path the chrome
     * view's own address bar does (src/main/tabs.ts's navigate()), so a
     * typed query and an absolute bookmark URL are both handled
     * correctly by the one mechanism, not two. */
    navigate: (input: string): void => { send({ type: 'navigate', input }) },
    /** Opens an address in a new tab behind this one. */
    openBeside: (input: string): void => { send({ type: 'openBeside', input }) },
    /** Why the dashboard the person chose is not the page shown, or null when it is; the page checks the shape. */
    getDashboardNotice: async (): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'getDashboardNotice' }),
    /** Asks for the person's own dashboard again, in this tab. */
    tryDashboardAgain: (): void => { send({ type: 'tryDashboardAgain' }) },
    /** Opens the Integrations page at the dashboards. */
    changeDashboard: (): void => { send({ type: 'changeDashboard' }) },
    /** The widgets the person added, in their order, and whether the list can be changed here; the page checks the shape. */
    getWidgets: async (): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'getWidgets' }),
    onWidgetsChanged: (listener: () => void): void => { ipcRenderer.on(NEWTAB_WIDGETS_CHANGED_CHANNEL, () => { listener() }) },
    /** Shows a widget over this tab at a place in the page, in CSS pixels from its top left corner: answers the handle of the placement, or none. */
    placeWidget: async (id: string, x: number, y: number, width: number, height: number): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'placeWidget', id, x, y, width, height }),
    /** Says where a placed widget now is, after the page scrolled or moved it: answers whether the placement took it. */
    moveWidget: async (placement: string, x: number, y: number, width: number, height: number): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'moveWidget', placement, x, y, width, height }),
    /** Takes a placed widget off the page. */
    unplaceWidget: (placement: string): void => { send({ type: 'unplaceWidget', placement }) },
    /** Puts a widget one place earlier (-1) or later (1) in the list; answers the list as it is then. */
    shiftWidget: async (id: string, by: number): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'shiftWidget', id, by }),
    /** Removes a widget the person added; answers the list as it is then. */
    removeWidget: async (id: string): Promise<unknown> => await ipcRenderer.invoke(NEWTAB_COMMAND_CHANNEL, { type: 'removeWidget', id })
  })
} else if (topFrame) {
  // ./ordinary-tab.ts's own doc: the SAME surface preload/app.ts gives
  // every ordinary tab, including its chrome-extension: gate -- this
  // branch means the dashboard tab was navigated away, and is now an
  // ordinary tab too (see this file's own header above).
  exposeOrdinaryTabSurface()
}
