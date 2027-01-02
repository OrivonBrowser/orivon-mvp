// The new-tab dashboard's IPC surface: read-only access to the bookmarks that are web addresses, what the page
// draws (its featured apps, its picture and how bright it is, the update button, the engines of its search box), navigating
// the CALLING tab, the update button's press and the switch of the search mode -- nothing else. The dashboard replaces about:blank for a fresh tab.
//
// A separate channel and a separate sender check from ipc.ts's
// registerShellIpc() on purpose. That check compares identity against the
// ONE chrome webContents of its window; more than one dashboard tab can
// exist at once, in any window, so there is no single webContents to
// compare against here. isFromDashboard() instead requires the sender
// frame to be its OWN webContents' top frame -- never an embedded
// subframe -- and at the dashboard's own URL, re-verified on EVERY call:
// a dashboard tab is an ordinary, navigable tab, and one that has since
// left the dashboard must fail this at once, not keep whatever trust it
// had when the channel was first wired. src/preload/newtab.ts makes the
// same check, independently, before exposing anything at all -- neither
// layer trusts the other.
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { Bookmark, BookmarkStore } from '../browsing/bookmarks.js'
import { NEWTAB_BACKGROUND_CHANGED_CHANNEL, NEWTAB_BRIGHTNESS_CHANGED_CHANNEL, NEWTAB_COMMAND_CHANNEL, NEWTAB_FEATURED_CHANGED_CHANNEL, NEWTAB_SEARCH_CHANGED_CHANNEL, NEWTAB_UPDATE_CHANGED_CHANNEL } from '../channels.js'
import type { BackgroundStore, PageBackground } from './background-store.js'
import type { FeaturedState } from './featured-state.js'
import type { FeaturedStore } from './featured-store.js'
import type { DashboardNotice } from './dashboard-choice.js'
import type { DashboardService } from './dashboard-service.js'
import type { NewTabSearch, NewTabSearchState } from './newtab-search.js'
import type { NewTabWidgetAnswer, NewTabWidgetCommand, NewTabWidgets } from './newtab-widgets.js'
import type { NewTabUpdate, UpdatePill } from '../self-update/update-pill.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import { createWidgetWatch } from './newtab-widget-watch.js'

/** The dashboard's grid holds no more than this many tiles. */
const DASHBOARD_TILES = 24

/** What the page needs to draw this profile's featured apps. */
export type FeaturedPrefs = Omit<FeaturedState, 'given'>

export type NewTabCommand =
  | { type: 'getBookmarks' }
  | { type: 'getFeatured' }
  | { type: 'getBackground' }
  | { type: 'getBrightness' }
  | { type: 'getUpdate' }
  | { type: 'askUpdate' }
  | { type: 'getSearch' }
  | { type: 'toggleSearchMode' }
  | { type: 'arrangeFeatured'; arrangement: unknown }
  | { type: 'navigate'; input: string }
  | { type: 'openBeside'; input: string }
  | { type: 'getDashboardNotice' }
  | { type: 'tryDashboardAgain' }
  | { type: 'changeDashboard' }
  | NewTabWidgetCommand

function prefsOf (featured: FeaturedStore): FeaturedPrefs {
  const { given: _given, ...prefs } = featured.get()
  return prefs
}

function isFromDashboard (event: IpcMainInvokeEvent, dashboardUrl: string): boolean {
  return event.senderFrame !== null &&
    event.senderFrame === event.sender.mainFrame &&
    event.senderFrame.url === dashboardUrl
}

/** Once per process: `ipcMain.handle` refuses a second registration of a channel. */
export function registerNewTabIpc (
  dashboardUrl: string,
  windows: WindowRegistry,
  bookmarks: BookmarkStore,
  featured: FeaturedStore,
  background: BackgroundStore,
  update: NewTabUpdate,
  /** Read at each call: the dashboard's choice is published after this runs. Absent, the page is never told its dashboard fell back. */
  dashboard: () => Pick<DashboardService, 'notice' | 'tryAgain' | 'settled'> | undefined = () => undefined,
  /** Read at each call: the widgets are published after the shell's installers have run. Absent, the page lists none. */
  widgets: () => NewTabWidgets | undefined = () => undefined,
  /** What the search box shows of the mode and its engines. Absent, the page draws no switch. */
  search?: NewTabSearch
): void {
  // The dashboards that asked for the picture, its brightness, the featured apps, the update button or the search's engines, to be told when any changes (a page asks for them all).
  // A page that has left the dashboard is dropped.
  const following = new Set<WebContents>()
  const watched = new WeakSet<WebContents>()
  const follow = (contents: WebContents): void => {
    following.add(contents)
    if (watched.has(contents)) return
    watched.add(contents)
    contents.once('destroyed', () => { following.delete(contents) })
  }
  const tellFollowers = (channel: string): void => {
    // Called from inside a store's own notification: a page that is gone must not stop the rest, nor make the change throw.
    for (const contents of following) {
      try {
        if (contents.isDestroyed() || contents.mainFrame.url !== dashboardUrl) following.delete(contents)
        else contents.send(channel)
      } catch {
        following.delete(contents)
      }
    }
  }
  background.onChange(() => { tellFollowers(NEWTAB_BACKGROUND_CHANGED_CHANNEL) })
  background.onBrightnessChange(() => { tellFollowers(NEWTAB_BRIGHTNESS_CHANGED_CHANNEL) })
  featured.onChange(() => { tellFollowers(NEWTAB_FEATURED_CHANGED_CHANNEL) })
  update.onChange(() => { tellFollowers(NEWTAB_UPDATE_CHANGED_CHANNEL) })
  search?.onChange(() => { tellFollowers(NEWTAB_SEARCH_CHANGED_CHANNEL) })
  const widgetWatch = createWidgetWatch(dashboardUrl, widgets)
  ipcMain.handle(
    NEWTAB_COMMAND_CHANNEL,
    async (event: IpcMainInvokeEvent, command: NewTabCommand): Promise<Bookmark[] | FeaturedPrefs | PageBackground | DashboardNotice | NewTabWidgetAnswer | NewTabSearchState | number | UpdatePill | null | undefined> => {
      if (!isFromDashboard(event, dashboardUrl)) {
        // Not the dashboard's own frame -- refuse silently, same
        // non-committal response ipc.ts's isFromChrome() gives, rather
        // than a thrown error that would confirm the channel exists.
        return undefined
      }

      switch (command.type) {
        case 'getBookmarks':
          // The first tab of a launch asks before the file is read.
          await bookmarks.load()
          // A tile navigates its own tab, and a tab's navigation never opens a local file.
          return bookmarks.getAll().filter((bookmark) => !/^file:/i.test(bookmark.url)).slice(0, DASHBOARD_TILES)
        case 'getBackground':
          follow(event.sender)
          return await background.current()
        case 'getBrightness':
          follow(event.sender)
          return background.brightness()
        case 'getUpdate':
          follow(event.sender)
          return update.shown()
        case 'askUpdate':
          // Asked in the window holding this tab, which a press has just put in use; what it asks about is main's own offer.
          update.ask(() => { windows.findOwner(event.sender)?.tabs.openInternal('settings', '/about') })
          return undefined
        case 'getSearch':
          follow(event.sender)
          return search?.shown() ?? null
        case 'toggleSearchMode':
          search?.toggle()
          return undefined
        case 'getFeatured':
          follow(event.sender)
          return prefsOf(featured)
        case 'arrangeFeatured':
          featured.arrange(command.arrangement)
          return undefined
        case 'getDashboardNotice':
          return dashboard()?.notice() ?? null
        case 'tryDashboardAgain': {
          // The tab that asked shows the dashboard again, or the built-in with the reason if it still does not load.
          dashboard()?.tryAgain()
          await dashboard()?.settled()
          const found = windows.findTab(event.sender)
          if (found !== null) found.window.tabs.refreshDashboard(found.tabId)
          return undefined
        }
        case 'changeDashboard': {
          const found = windows.findTab(event.sender)
          if (found !== null) found.window.tabs.openInternal('settings', '/integrations/type/dashboard')
          return undefined
        }
        case 'getWidgets':
          widgetWatch.watch(event.sender)
          return await widgets()?.answer(command, event.sender) ?? { widgets: [], editable: false }
        case 'placeWidget':
        case 'moveWidget':
        case 'unplaceWidget':
        case 'shiftWidget':
        case 'removeWidget':
          // The tab that asked is the owner of what is placed, resolved from the event and never named by the page.
          return await widgets()?.answer(command, event.sender)
        case 'navigate': {
          // Resolved from the event's OWN sender, in whichever window holds
          // it, never a tab id the page could simply claim -- a dashboard
          // tab navigates itself, nothing else.
          const found = windows.findTab(event.sender)
          if (found !== null) found.window.tabs.navigate(found.tabId, command.input)
          return undefined
        }
        case 'openBeside': {
          // Behind the tab that asked and with its tunnel choice: a fresh tab, then the navigation the address bar would make. With no room for a
          // tab, `createTab` answers the one in front, which must not be navigated in its place.
          const found = windows.findTab(event.sender)
          if (found === null || typeof command.input !== 'string') return undefined
          const { tabs } = found.window
          const front = tabs.getState().activeTabId
          const made = tabs.createTab(undefined, false, undefined, tabs.record(found.tabId)?.tunnelChoice)
          if (made !== '' && made !== front) tabs.navigate(made, command.input)
          return undefined
        }
      }
    }
  )
}
