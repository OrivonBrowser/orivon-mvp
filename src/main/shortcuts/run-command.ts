// What each command does to the window it was pressed in. The shell already
// has a method for nearly all of them; this maps a command to that method.
import { SHELL_EVENT_CHANNEL } from '../channels.js'
import { toggleExtensionsMenu } from '../extensions/extensions-menu-command.js'
import { findStep, openFind } from '../find/find-commands.js'
import { toggleCaret } from '../focus/caret-runner.js'
import { cyclePane, goToChromePane } from '../focus/pane-cycle.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { closeOthers, closeToRight, duplicateTab, toggleMute, togglePin } from '../shell/tab-commands.js'
import { openBookmarkAllTabs, starCommand } from '../shell/bookmark-bubble/open-edit.js'
import { toggleBookmarksBar } from '../shell/bookmarks-bar/bar-visibility.js'
import { openFileCommand } from '../shell/open-file-command.js'
import { moveToNewWindow } from '../shell/tab-move.js'
import { goHome } from '../shell/home.js'
import { startNavigation } from '../shell/leave-page-prompt.js'
import { NAVIGATION_MODULE, OMNIBOX_MODULE } from '../omnibox/omnibox-names.js'
import { sendChromeEvent } from '../shell/shell-events.js'
import { cascadeFrom } from '../shell/window-options.js'
import type { ShellWindowOptions } from '../shell/window-options.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { ShellServices } from '../shell/shell-services.js'
import { sleepFrontTab } from '../memory-saver/sleep-command.js'
import { reopenClosed } from '../session-restore/reopen.js'
import { openCertificate } from '../auth/certificate-open.js'
import { groupTabNew, shownNeighbour, stepTab, ungroupTab } from '../tab-groups/groups-runner.js'
import { openQr } from '../qr/qr-open.js'
import { copyLinkCommand, copyWebLinkCommand, emailLinkCommand } from '../os/share-commands.js'
import { realShareDeps } from '../os/share-runner.js'
import { openShortcutSheet } from '../os/shortcut-open.js'
import { AGENT_ENTRY } from '../agent-panel/agent-entry.js'
import { sidePanelFor } from '../side-panel/side-panel-host.js'
import { TAB_SEARCH_OVERLAY } from '../tab-search/tab-search-overlay.js'
import { dismissRestoreOffer } from '../startup/restore-offer.js'
import { kioskAllows } from '../window-state/kiosk.js'
import type { CommandId } from './commands.js'
import { pdfCommand, pipCommand, printCommand, saveCommand, screenshotCommand, viewSourceCommand } from '../page-tools/page-commands.js'
import { realDeps } from '../page-tools/real-deps.js'
import { readerCommand } from '../reader/reader-command.js'
import { extensionsPath } from '../pages/internal-pages.js'

/** A new dependency of a command is a `ShellServices` member, never a field here. */
export interface CommandDeps {
  readonly services: ShellServices
  readonly openWindow: (options?: ShellWindowOptions) => void
  /** The displays as they are now: a saved window's place is used only where one of them shows it. */
  readonly displays: () => ReadonlyArray<{ readonly bounds: { x: number, y: number, width: number, height: number } }>
  readonly quit: () => void
}

export function runCommand (id: CommandId, target: ShellWindow, deps: CommandDeps): void {
  const { tabs, window, chrome } = target
  const { services } = deps
  if (services.kiosk && !kioskAllows(id)) return
  const { tabs: order, activeTabId } = tabs.getState()
  const active = order.find((tab) => tab.id === activeTabId)
  const goTo = (index: number): void => {
    const tab = order[index]
    if (tab !== undefined) tabs.activateTab(tab.id)
  }
  const activeIndex = order.findIndex((tab) => tab.id === activeTabId)

  switch (id) {
    case 'tab.new': tabs.createTab(undefined, true, undefined, tabs.newTabTunnelChoice(activeTabId ?? undefined)); return
    case 'file.open': void openFileCommand(target).catch((error: unknown) => { console.error('[shortcuts] open file command failed:', error) }); return
    case 'tab.close': if (active !== undefined) tabs.closeTab(active.id); return
    case 'tab.next': case 'tab.previous': {
      const next = shownNeighbour(tabs, activeTabId, id === 'tab.next' ? 1 : -1)
      if (next !== undefined) tabs.activateTab(next)
      return
    }
    case 'tab.goto1': goTo(0); return
    case 'tab.goto2': goTo(1); return
    case 'tab.goto3': goTo(2); return
    case 'tab.goto4': goTo(3); return
    case 'tab.goto5': goTo(4); return
    case 'tab.goto6': goTo(5); return
    case 'tab.goto7': goTo(6); return
    case 'tab.goto8': goTo(7); return
    case 'tab.gotoLast': goTo(order.length - 1); return
    case 'nav.back': if (active !== undefined) tabs.back(active.id); return
    case 'nav.forward': if (active !== undefined) tabs.forward(active.id); return
    case 'nav.reload': if (active !== undefined) tabs.reload(active.id); return
    case 'nav.hardReload': {
      // Through the shell's own start, so "Leave" in the page's leave question runs it again.
      const page = tabs.activeWebContents()
      if (page !== undefined) startNavigation(page, () => { page.reloadIgnoringCache() })
      return
    }
    case 'nav.home': goHome(tabs, services.settings, { newTab: false }); return
    case 'nav.stop': tabs.activeWebContents()?.stop(); return
    case 'focus.nextPane': cyclePane({ window: target, services }, 1); return
    case 'focus.previousPane': cyclePane({ window: target, services }, -1); return
    case 'focus.toolbar': goToChromePane({ window: target, services }, 'toolbar'); return
    case 'nav.focusAddress':
      chrome.webContents.focus()
      chrome.webContents.send(SHELL_EVENT_CHANNEL, { type: 'focusAddress' })
      return
    case 'nav.focusSearch':
      chrome.webContents.focus()
      sendChromeEvent(target, OMNIBOX_MODULE, { type: 'focusSearch' })
      sendChromeEvent(target, NAVIGATION_MODULE, { type: 'focusSearch' })
      return
    case 'search.toggleMode': services.settings.set('search.mode', services.settings.get('search.mode') === 'web3' ? 'web2' : 'web3'); return
    case 'zoom.in': case 'zoom.out': case 'zoom.reset': {
      const origin = active === undefined ? null : originFromUrl(active.url)
      if (origin === null) return
      if (id === 'zoom.reset') services.zoom.reset(origin)
      else services.zoom.step(origin, id === 'zoom.in' ? 'in' : 'out')
      return
    }
    case 'find.open': dismissRestoreOffer(target); openFind(target); return
    case 'find.next': dismissRestoreOffer(target); findStep(target, true); return
    case 'find.previous': dismissRestoreOffer(target); findStep(target, false); return
    case 'history.open': tabs.openInternal('history'); return
    case 'privacy.clearData': tabs.openInternal('settings', '/privacy#clear-data'); return
    case 'bookmarks.open': tabs.openInternal('bookmarks'); return
    case 'devtools.toggle': void services.devtools.toggle(tabs.activeWebContents()).catch((error: unknown) => { console.error('[shortcuts] toggling the developer tools failed:', error) }); return
    case 'devtools.console': void services.devtools.openConsole(tabs.activeWebContents()).catch((error: unknown) => { console.error('[shortcuts] open console failed:', error) }); return
    case 'tasks.open': tabs.openInternal('tasks'); return
    // Saves a page that is new and opens the bubble; on a saved page it only opens it, so the key never removes one.
    case 'bookmark.toggle': starCommand({ window: target, services }); return
    case 'bookmark.allTabs': openBookmarkAllTabs({ window: target, services }); return
    case 'window.new': deps.openWindow({ place: cascadeFrom(window.getBounds()) }); return
    case 'tab.moveLeft': case 'tab.moveRight': if (active !== undefined) stepTab(tabs, active.id, id === 'tab.moveRight' ? 1 : -1); return
    case 'split.toggle': if (active !== undefined) tabs.splits.toggle(active.id); return
    case 'split.focusOther': if (active !== undefined) tabs.splits.focusOther(active.id); return
    case 'split.swap': if (active !== undefined) tabs.splits.swap(active.id); return
    case 'split.rotate': if (active !== undefined) tabs.splits.rotate(active.id); return
    case 'tab.reopen': reopenClosed(target, deps); return
    case 'tab.moveToNewWindow':
      if (active !== undefined) moveToNewWindow(target, active.id, deps.openWindow, cascadeFrom(window.getBounds()))
      return
    case 'tab.duplicate': if (active !== undefined) duplicateTab(tabs, active.id); return
    case 'tab.pin': if (active !== undefined) togglePin(tabs, active.id); return
    case 'tab.mute': if (active !== undefined) toggleMute(tabs, active.id); return
    case 'tab.closeOthers': if (active !== undefined) closeOthers(tabs, active.id); return
    case 'tab.closeRight': if (active !== undefined) closeToRight(tabs, active.id); return
    case 'tab.group': if (active !== undefined) groupTabNew({ window: target, services }, active.id); return
    case 'tab.ungroup': if (active !== undefined) ungroupTab({ window: target, services }, active.id); return
    case 'tab.sleep': if (active !== undefined) void sleepFrontTab(target, active.id).catch((error: unknown) => { console.error('[shortcuts] sleep front tab failed:', error) }); return
    case 'tab.search': target.overlays.toggle(TAB_SEARCH_OVERLAY); return
    case 'window.newPrivate': services.profiles.openPrivate(); return
    case 'window.newPrivateNym': services.profiles.openPrivateNym(); return
    case 'profiles.open': tabs.openInternal('profiles'); return
    case 'downloads.open': tabs.openInternal('downloads'); return
    case 'window.close': window.close(); return
    case 'window.fullscreen': window.setFullScreen(!window.isFullScreen()); return
    case 'bookmarks.toggleBar': toggleBookmarksBar(services); return
    case 'window.alwaysOnTop': window.setAlwaysOnTop(!window.isAlwaysOnTop()); return
    case 'sidePanel.toggle': sidePanelFor(target).toggle(); return
    case 'aiAgent.toggle': sidePanelFor(target).toggle(AGENT_ENTRY); return
    case 'settings.open': tabs.openInternal('settings'); return
    case 'passwords.open': tabs.openInternal('settings', '/passwords'); return
    case 'siteSettings.open': tabs.openInternal('settings', '/sites'); return
    case 'about.open': tabs.openInternal('about'); return
    case 'report.open': tabs.openInternal('report'); return
    case 'extensions.open': tabs.openInternal('settings', extensionsPath()); return
    case 'extensions.menu': toggleExtensionsMenu(target, services.isPrivate && services.extensionsLoaded.count() === 0); return
    case 'import.open': tabs.openInternal('import'); return
    case 'app.quit': deps.quit(); return
    case 'page.print': void printCommand(target, realDeps).catch((error: unknown) => { console.error('[shortcuts] print command failed:', error) }); return
    case 'page.pdf': void pdfCommand(target, realDeps).catch((error: unknown) => { console.error('[shortcuts] pdf command failed:', error) }); return
    case 'page.save': void saveCommand(target, realDeps).catch((error: unknown) => { console.error('[shortcuts] save command failed:', error) }); return
    case 'page.viewSource': void viewSourceCommand(target).catch((error: unknown) => { console.error('[shortcuts] view source command failed:', error) }); return
    case 'page.reader': readerCommand(target, services); return
    case 'caret.toggle': toggleCaret({ window: target, services }); return
    case 'share.copyLink': void copyLinkCommand(target, realShareDeps).catch((error: unknown) => { console.error('[shortcuts] copy link command failed:', error) }); return
    case 'share.copyWebLink': void copyWebLinkCommand(target, realShareDeps).catch((error: unknown) => { console.error('[shortcuts] copy web link command failed:', error) }); return
    case 'share.email': void emailLinkCommand(target, realShareDeps).catch((error: unknown) => { console.error('[shortcuts] email link command failed:', error) }); return
    case 'site.certificate': openCertificate(target); return
    case 'site.shortcut': openShortcutSheet(target, services); return
    case 'page.screenshot': void screenshotCommand(target).catch((error: unknown) => { console.error('[shortcuts] screenshot command failed:', error) }); return
    case 'page.qr': openQr(target); return
    case 'page.pip': void pipCommand(target).catch((error: unknown) => { console.error('[shortcuts] pip command failed:', error) }); return
  }
}
