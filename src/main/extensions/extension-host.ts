// Wires electron-chrome-extensions (ADR-0043) into the shell. Two calls, in
// order:
//
//   1. createExtensionHost(preloadPath), from extensionsSubsystem.afterReady,
//      BEFORE the first loadExtension() -- the library's own
//      'extension-loaded' listener (vendor/.../src/browser/index.ts) must
//      already be attached to session.defaultSession to see every extension,
//      including the first one this process loads.
//   2. attachExtensionShell(ctx, services, shellSession), from
//      src/main/index.ts, once ShellServices exist -- the shell's windows
//      are created after every subsystem runs, so extension-host-impl.ts's
//      callbacks (createTab, createWindow, ...) reject cleanly if an
//      extension somehow calls one before this runs.
import { app, session, webContents } from 'electron'
import type { BaseWindow, Session, WebContents } from 'electron'
// Virtual specifiers (electron-chrome-extensions-lib.d.ts's own header says
// why): electron.vite.config.ts's alias resolves each to the real vendor
// file for bundling; tsc uses that .d.ts's ambient declaration instead.
import { ElectronChromeExtensions } from 'orivon:crx-extensions'
import { setSessionPartitionResolver } from 'orivon:crx-extensions-partition'
import { callingExtensionId, setEventListenerFilter, setMessageSenderIdCheck, setRemoteMessageSenderCheck } from 'orivon:crx-extensions-router'
import { setCookieHostAccessCheck } from 'orivon:crx-extensions-cookies'
import { setTabUrlAccessCheck, setTabHostAccessCheck, setUrlPatternMatcher } from 'orivon:crx-extensions-tabs'
import { setOpenPopupAnchor, setPopupHost, setTabCaptureInvocationRecorder } from 'orivon:crx-extensions-browser-action'
import { setTabCaptureConsumedCheck, setTabCaptureGrantRecorder, setTabCaptureInvocationCheck, setTabCaptureStateListener } from 'orivon:crx-extensions-tab-capture'
import type { ShellServices } from '../shell/shell-services.js'
import { setPageMenuItemsSource } from '../shell/page-menu-items.js'
import type { SubsystemContext } from '../registry.js'
import { setCapturedByExtension } from '../shell/signals/sharing.js'
import { mintTabCaptureGrant, wasTabCaptureGrantConsumed } from '../sessions/tab-capture-grants.js'
import { RUN_LAST, webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { matchesExtensionUrlPattern } from './url-pattern.js'
import { EXTENSION_SANDBOX_CSP_FILTER, extensionSandboxCsp } from './extension-sandbox-csp.js'
import { eventListenerFilter } from './extension-event-filter.js'
import { closeCurrentPopup, installBackgroundPagePolicy, installPopupPolicy } from './extension-popup-policy.js'
import { extensionPopupHost, wirePopupHost } from './extension-popup-host.js'
import { hasPendingNavigation, watchNavigations } from './extension-pending-navigation.js'
import { anchorFor } from './extension-action-anchor.js'
import { buildHostImpl, EXTENSION_FOCUS_HANDOVER_MS, extensionJustActivatedTab, isExtensionActivatingTab, isLoadedExtension, shellInitiated, type ShellBridge } from './extension-host-impl.js'
import { watchPinSetting } from './action-pins-runner.js'
import { watchForMissedServiceWorkerPreload } from './extension-sw-preload-recovery.js'
import { beginDnrReload, endDnrReload } from './extensions-dnr.js'
import { createExtensionPageRecovery, RELOAD_AFTER_GRACE_MS, type ExtensionPageRecovery } from './extension-pages-reload.js'
import { isExtensionOpened } from './extension-opened-pages.js'
import { senderMatchesClaimedExtensionId } from './extension-sender-id-check.js'
import { registerSandboxPageQuery } from './extension-sandbox-page-query.js'
import { apiOrHostAccessFor, hostAccessFor, mayInsertCss } from './extension-host-access.js'
import { clearInvocationsForExtension, hasRecentInvocation } from './extension-tab-invocation.js'
import { recordExtensionInvocation } from './side-panel-gesture.js'
import { sidePanelWindowOf } from './side-panel-pages.js'
import { profileEntryOf, profileEntries } from './profile-registry.js'
import { syncToolbarPartition } from './toolbar-partition.js'

/** The session's extensions emitter takes one `extension-unloaded` listener from each extension subsystem: the
 * vendored library's eight, the invocation ledger, the dNR engine, the bookmarks and manifest APIs, the command
 * keys, the side panel and the loaded-extensions feed, which is past Node's warning line of ten. Set here, before the first of them
 * attaches, and above the count with room for a subsystem to come, not unlimited: a listener added per extension or
 * per navigation still warns. */
export const EXTENSIONS_LISTENER_ROOM = 32

/** The `<browser-action-list partition="...">` token that resolves to
 * `session.defaultSession`, where every extension runs -- the default
 * session has no name of its own for `session.fromPartition()` to find, so
 * partition.ts's resolver is taught this one extra string. Set on the shell
 * preload too (src/preload/shell.ts), duplicated rather than imported for
 * the same reason APP_TAB_FLAG is (tab-view.ts's own comment). */
export const EXTENSIONS_DEFAULT_PARTITION = 'orivon-extensions-default'

let bridge: ShellBridge | undefined
let hostExtensions: ElectronChromeExtensions | undefined
let pageRecovery: ExtensionPageRecovery<WebContents> | undefined

/** Brings back the open pages of an extension around a reload Orivon makes: a tab opened before it keeps a dead extension context until it is navigated again. */
export const extensionPagesAroundReload = {
  begin: (id: string): void => { pageRecovery?.begin(id) },
  end: (id: string): void => { pageRecovery?.end(id) },
  reloading: (id: string): boolean => pageRecovery?.reloading(id) === true,
  sweep: (id: string): void => { pageRecovery?.sweep(id, webContents.getAllWebContents()) }
}

/** The library's host; undefined until `createExtensionHost` has run. */
export function extensionHost (): ElectronChromeExtensions | undefined {
  return hostExtensions
}

/** The library instance that serves `target`: the default session's, or the one of a profile session that has the person's extensions. */
export function hostForSession (target: Session): ElectronChromeExtensions | undefined {
  return ElectronChromeExtensions.fromSession(target)
}

/** The shell's services once the first window exists, undefined before. */
export function shellServices (): ShellServices | undefined {
  return bridge?.services
}

const shellWaiters: Array<(services: ShellServices) => void> = []

/** Runs `run` with the shell's services: now when they exist, else once the first window attaches. */
export function whenShellServices (run: (services: ShellServices) => void): void {
  if (bridge !== undefined) run(bridge.services)
  else shellWaiters.push(run)
}

/** Constructs the library, once, before any extension loads. `preloadPath`
 * is `extensions-subsystem.ts`'s bundle of `vendor/.../src/preload.ts` PLUS
 * Orivon's own service-worker-preload health check
 * (src/preload/extension-api.ts, extension-sw-preload-recovery.ts's own
 * header says why the check rides inside this one preload rather than a
 * second registration). docs/open-questions.md A289 has the open question
 * this exists for: under `--no-sandbox`, NOTHING registered as a
 * 'service-worker'-type session preload ever runs for a worker, reproduced
 * 100%. Sandboxed, it does run, but a freshly loaded extension's first
 * worker still races its registration and misses every time (measured:
 * 20/20 cold starts of a fixture extension, 4/4 of four real ones) --
 * watchForMissedServiceWorkerPreload's one-time reload recovers every miss
 * (0 failures after reload, same measurements), for either cause. */
export function createExtensionHost (preloadPath: string): ElectronChromeExtensions {
  const sessionExtensions = session.defaultSession.extensions
  sessionExtensions.setMaxListeners(Math.max(sessionExtensions.getMaxListeners(), EXTENSIONS_LISTENER_ROOM))
  setSessionPartitionResolver((partition) =>
    partition === EXTENSIONS_DEFAULT_PARTITION ? session.defaultSession : session.fromPartition(partition))
  setMessageSenderIdCheck(senderMatchesClaimedExtensionId)
  setEventListenerFilter(eventListenerFilter)
  setUrlPatternMatcher(matchesExtensionUrlPattern)
  setCookieHostAccessCheck((manifest, url, extensionId) => hostAccessFor(extensionId, manifest, url))
  setTabUrlAccessCheck((manifest, url, extensionId, tabId) => apiOrHostAccessFor(extensionId, manifest, 'tabs', url, tabId))
  setTabHostAccessCheck((manifest, url, extensionId, tabId) => mayInsertCss(extensionId, manifest, url, tabId))
  setTabCaptureInvocationRecorder(recordExtensionInvocation)
  setTabCaptureInvocationCheck(hasRecentInvocation)
  setTabCaptureGrantRecorder((extensionId, targetTabId) => { mintTabCaptureGrant(extensionId, targetTabId, Date.now()) })
  setTabCaptureConsumedCheck(wasTabCaptureGrantConsumed)
  // A captured tab carries the mark a shared one does.
  setTabCaptureStateListener(setCapturedByExtension)
  // Orivon patch (UPSTREAM.md patch 33): the activeTab-style
  // invocation ledger (extension-tab-invocation.ts) otherwise survives a
  // disable/uninstall/crash -- the same 'extension-unloaded' signal
  // offscreen.ts's own listener and tab-capture.ts's own listener already
  // key their own teardown off.
  const invocationSessionExtensions = session.defaultSession.extensions || session.defaultSession
  invocationSessionExtensions.addListener('extension-unloaded', (_event, extension) => {
    clearInvocationsForExtension(extension.id)
  })
  // Orivon patch (UPSTREAM.md patch 37): the vendored preload's own
  // synchronous query, before it ever calls injectExtensionAPIs() --
  // extension-sandbox-page-query.ts's own doc.
  registerSandboxPageQuery()
  // Orivon patch (UPSTREAM.md patch 40): the real A302 fix -- gives a
  // manifest sandbox.pages document Chrome's own CSP `sandbox`, so it
  // actually gets an opaque origin, rather than only withholding chrome.*
  // (patch 37) from a page that still runs at the extension's own origin.
  webRequestOwnerFor(session.defaultSession).onHeadersReceived(
    RUN_LAST,
    EXTENSION_SANDBOX_CSP_FILTER,
    (url) => url.startsWith('chrome-extension://'),
    extensionSandboxCsp()
  )

  hostExtensions = new ElectronChromeExtensions({
    license: 'GPL-3.0',
    session: session.defaultSession,
    preloadPath,
    ...buildHostImpl(() => bridge, callingExtensionId, session.defaultSession),
    frontTracked
  })

  // extension-sw-preload-recovery.ts must not import extensions-dnr.ts
  // itself (its own header says why -- a preload script imports from that
  // file too), so this call site is what supplies the dNR-specific reload
  // marking: extensions-dnr.ts's own 'extension-unloaded' handler would
  // otherwise drop session rules, badge mode and its webRequest
  // registration for a worker recovering from a missed preload, which is
  // not a real unload.
  //
  // The same reload leaves a tab of the extension behind: the welcome tab a
  // first worker opens on install is loaded while the extension is removed,
  // and its failure can be reported after the reload ends. Only tabs are
  // navigated again, never the extension's hidden offscreen document.
  const recovery = createExtensionPageRecovery<WebContents>({
    now: Date.now,
    graceMs: RELOAD_AFTER_GRACE_MS,
    isEligible: (wc, id) => sidePanelWindowOf(wc) !== undefined || (bridge?.services.windows.findTab(wc) != null && isExtensionOpened(wc, id))
  })
  app.on('web-contents-created', (_event, wc) => {
    watchNavigations(wc)
    wc.on('did-fail-load', (_failEvent, errorCode, _description, url, isMainFrame) => {
      if (isMainFrame) recovery.pageFailed(wc, url, errorCode)
    })
  })
  watchForMissedServiceWorkerPreload(session.defaultSession, (id, phase) => {
    if (phase === 'start') {
      beginDnrReload(id)
      recovery.begin(id)
    } else {
      endDnrReload(id)
      recovery.end(id)
    }
  }, (id) => { recovery.sweep(id, webContents.getAllWebContents()) })
  pageRecovery = recovery

  const popupPolicy = { services: () => bridge?.services, isLoaded: isLoadedExtension }
  installPopupPolicy(hostExtensions, popupPolicy)
  installBackgroundPagePolicy(popupPolicy, (target) => target === session.defaultSession || profileEntryOf(target) !== undefined)
  // The popup is a view in its window: Orivon attaches and places it, and gives the keyboard back to the
  // tab in front. An opened-by-the-extension popup anchors at its own toolbar icon, as a click does.
  setPopupHost(extensionPopupHost)
  wirePopupHost({
    focusTab: (window) => {
      const owner = bridge?.services.windows.all().find((candidate) => candidate.window === window)
      const tab = owner?.tabs.activeWebContents()
      if (tab !== undefined && !tab.isDestroyed()) tab.focus()
    },
    // A tab the popup's own extension opens takes the keyboard, and that must not close the popup.
    keepOpenOnBlur: (popup) => extensionJustActivatedTab(popup),
    focusHandoverMs: EXTENSION_FOCUS_HANDOVER_MS,
    // A popup opened over a page that is still navigating survives the blur that page's commit causes.
    navigationInFlight: (window) => {
      const owner = bridge?.services.windows.all().find((candidate) => candidate.window === window)
      const tab = owner?.tabs.activeWebContents()
      return tab !== undefined && !tab.isDestroyed() && hasPendingNavigation(tab) ? tab : undefined
    }
  })
  setOpenPopupAnchor(async (extensionId, window) => {
    const owner = bridge?.services.windows.all().find((candidate) => candidate.window === window)
    return owner === undefined ? undefined : await anchorFor(owner, extensionId)
  })

  return hostExtensions
}

/**
 * A library instance for a profile session, built before the first extension loads into it: the extension's `chrome.tabs`,
 * `chrome.windows`, toolbar button and popup act on the tabs of that session, as the default session's instance does on its own.
 * What the default session's instance sets once for every instance (the checks on the router, the preload paths of the
 * popup, the toolbar's anchor) is not set again; what is of the session (the popup policy, the sandbox pages' CSP, the
 * service-worker health check) is. The invocation ledger is the process's, keyed by tab, so a copy leaving does not clear it.
 */
export function createProfileExtensionHost (target: Session, preloadPath: string): ElectronChromeExtensions {
  const sessionExtensions = target.extensions
  sessionExtensions.setMaxListeners(Math.max(sessionExtensions.getMaxListeners(), EXTENSIONS_LISTENER_ROOM))
  webRequestOwnerFor(target).onHeadersReceived(
    RUN_LAST,
    EXTENSION_SANDBOX_CSP_FILTER,
    (url) => url.startsWith('chrome-extension://'),
    extensionSandboxCsp()
  )
  const host = new ElectronChromeExtensions({
    license: 'GPL-3.0',
    session: target,
    preloadPath,
    ...buildHostImpl(() => bridge, callingExtensionId, target),
    frontTracked
  })
  watchForMissedServiceWorkerPreload(target)
  installPopupPolicy(host, { services: () => bridge?.services, isLoaded: isLoadedExtension })
  return host
}

/** Only a chrome view's own top frame may address another session's tabs
 * and windows APIs over crx-msg-remote (the `<browser-action-list>` channel)
 * -- the same identity+URL shape `isFromChrome` checks (chrome-ipc.ts's own doc).
 * `chromeUrls` is rebuilt on every check rather than cached once: a second
 * window's chrome view is a different webContents at the same
 * `--orivon-shell-url`, and there is no single "the" chrome view. */
function isFromChromeView (sender: WebContents): boolean {
  if (bridge === undefined) return false
  return bridge.services.windows.all().some((w) => w.chrome.webContents === sender)
}

/** Every WebContents this host has told the library about -- membership
 * only, never a property read on the object itself. Reading `.session` on a
 * tab whose webContents already finished being destroyed throws -- true of
 * an unexpected teardown (a crash: src/main/shell/tabs.ts's own 'destroyed'
 * handler runs forgetTab() well after destruction), even though an ordinary
 * close (closeTab(), or dispose() when the window itself closes) routes
 * through forgetTab() -- which calls tabClosed() -- while the webContents
 * is still live, well before it is actually destroyed. A `Set`, not a
 * `WeakSet`: `.delete()` on tabClosed/viewReplaced must be reachable
 * without a second read of the (possibly destroyed) key.
 */
const trackedTabs = new Set<WebContents>()

/** Whether `webContentsId` is a tab the library tracks: the id an extension's `tabId` names. */
export function isExtensionTab (webContentsId: number): boolean {
  const contents = webContents.fromId(webContentsId)
  return contents !== undefined && trackedTabs.has(contents)
}

/** Whether the page in front of `window` is a tab some library instance tracks: what lets a click open an extension's popup with no tab only over a page none does. */
function frontTracked (window: BaseWindow): boolean {
  const front = bridge?.services.windows.all().find((candidate) => candidate.window === window)?.tabs.activeWebContents()
  return front !== undefined && trackedTabs.has(front)
}

/**
 * A tab an extension can see: one a library instance tracks (a tab in a session with no extensions is none) and not an
 * Orivon page. Every API that names a tab, the side panel, the command keys and the page menu use this one rule.
 */
export function isVisibleExtensionTab (contents: WebContents): boolean {
  const services = bridge?.services
  return services !== undefined && !contents.isDestroyed() && trackedTabs.has(contents) && services.internalPages.pageOf(contents) === undefined
}

/** The library instances there are: the default session's, and one for each profile session. */
function allHosts (): ElectronChromeExtensions[] {
  const hosts: ElectronChromeExtensions[] = hostExtensions === undefined ? [] : [hostExtensions]
  for (const entry of profileEntries()) {
    const host = hostForSession(entry.session)
    if (host !== undefined) hosts.push(host)
  }
  return hosts
}

/** The profile page each tab holds open, remembered so that its close needs no read of a web contents that may be gone. */
const openInProfile = new WeakMap<WebContents, { readonly key: number, readonly close: (key: number) => void }>()

/** A page of a website is open in `wc`'s session, if it is a profile's: what decides whether that profile's extensions run. A page of an extension is not a website. */
function openedInProfile (wc: WebContents): void {
  const entry = profileEntryOf(wc.session)
  if (entry === undefined) return
  const isWebsite = (): boolean => !wc.isDestroyed() && !wc.getURL().startsWith('chrome-extension://')
  openInProfile.set(wc, { key: wc.id, close: (key) => { entry.demand.closed(key) } })
  entry.demand.opened(wc.id, isWebsite)
  // A tab sent to an extension page (or back to a website) changes the answer without any tab event.
  wc.on('did-navigate', () => { entry.demand.recheck() })
}

function closedInProfile (wc: WebContents): void {
  const held = openInProfile.get(wc)
  if (held === undefined) return
  openInProfile.delete(wc)
  held.close(held.key)
}

/** Tabs handed to another window alive: between their window's `tabClosed` and the other's `tabCreated`,
 * still the same tab for the library. */
const movingTabs = new Set<WebContents>()

function notifyShell (wc: WebContents, run: (wc: WebContents) => void): void {
  shellInitiated.add(wc)
  try {
    run(wc)
  } finally {
    shellInitiated.delete(wc)
  }
}

/** Wires every window's tab lifecycle into the library's own tab store, and
 * makes the toolbar's crx: icons load in the chrome session. */
export function attachExtensionShell (ctx: SubsystemContext, services: ShellServices, shellSession: Session): void {
  bridge = { ctx, services }
  for (const run of shellWaiters.splice(0)) run(services)
  watchPinSetting(services)

  setRemoteMessageSenderCheck((event) => event.type === 'frame' && isFromChromeView(event.sender))
  // What extensions add to a page's right-click menu: the menu of a tab the library tracks, whatever permissions its site holds.
  setPageMenuItemsSource((wc, params) => {
    const host = hostForSession(wc.session)
    return host === undefined || !isVisibleExtensionTab(wc) ? [] : host.getContextMenuItems(wc, params)
  })

  /** The toolbar of the window holding `wc` speaks to the instance of the session `wc` runs in. */
  const pointToolbarAt = (wc: WebContents): void => {
    const found = bridge?.services.windows.findTab(wc)
    if (found == null) return
    syncToolbarPartition(found.window.chrome.webContents, profileEntryOf(wc.session)?.partition ?? EXTENSIONS_DEFAULT_PARTITION)
  }

  /** Tells every instance but `wc`'s own that no tab of theirs is in front of `window`. */
  const clearOthers = (wc: WebContents, window: BaseWindow): void => {
    const own = hostForSession(wc.session)
    for (const host of allHosts()) if (host !== own) host.clearActiveTab(window)
  }

  services.tabLifecycle.subscribe({
    pageOpened: (source, target, url) => { hostForSession(source.session)?.navigationTargetCreated(source, target, url) },
    tabClosing: (info) => {
      const wc = info.record.view.webContents
      if (info.reason === 'moved' && trackedTabs.has(wc)) movingTabs.add(wc)
    },
    tabCreated: (wc, win) => {
      if (movingTabs.delete(wc)) {
        if (win !== undefined && !wc.isDestroyed()) notifyShell(wc, (t) => hostForSession(t.session)?.moveTab(t, win))
        return
      }
      // wc is freshly created here, in every case -- safe to read .session.
      const host = hostForSession(wc.session)
      if (win === undefined || host === undefined) return
      trackedTabs.add(wc)
      host.addTab(wc, win)
      openedInProfile(wc)
      // The library takes a tab it is handed to be the one in front when its instance has none in the window. A tab opened behind
      // one of another session (or behind a page the library does not track) must not be that: the instance has no tab in front.
      // Asked of the window, not of the tab: a tab is announced before it is among its window's tabs.
      const front = bridge?.services.windows.all().find((candidate) => candidate.window === win)?.tabs.activeWebContents()
      if (front !== undefined && front !== wc && (!trackedTabs.has(front) || hostForSession(front.session) !== host)) host.clearActiveTab(win)
    },
    tabActivated: (wc) => {
      const found = bridge?.services.windows.findTab(wc)
      // A tab in a window that ended is in front of nothing, and the library cannot name that window.
      if (found?.window.window.isDestroyed() === true) return
      // Chrome closes an open browserAction popup the moment the PERSON
      // switches tabs -- 'browser-action-popup-created' wires the same
      // close for the active tab's own navigation; this is the other half.
      // Never for a switch the popup's own extension just made through
      // chrome.tabs.create/update (isExtensionActivatingTab's own doc):
      // test/extensions/e2e-extensions-toolbar.test.ts deliberately keeps the popup
      // open and interactive across its own chrome.tabs.create() call.
      if (!isExtensionActivatingTab()) closeCurrentPopup()
      pointToolbarAt(wc)
      if (trackedTabs.has(wc)) {
        if (found != null) clearOthers(wc, found.window.window)
        notifyShell(wc, (t) => hostForSession(t.session)?.selectTab(t))
        return
      }
      // The shell activated a tab this library never learned about (an
      // `orivon:` page, or a granted app in its own partition) -- tell every
      // instance there is no active tab in that tab's window, rather than leaving
      // it pointed at whatever tracked tab was active before (extension-host.ts's
      // own `trackedTabs` doc; ExtensionStore.clearActiveTab's own doc).
      if (found != null) for (const host of allHosts()) host.clearActiveTab(found.window.window)
    },
    tabClosed: (wc) => {
      if (!trackedTabs.has(wc) || movingTabs.has(wc)) return
      trackedTabs.delete(wc)
      closedInProfile(wc)
      // ElectronChromeExtensions.removeTab() itself reads wc.session to
      // validate its argument, which throws once wc is destroyed -- the
      // case trackedTabs exists to route around, not this call.
      if (!wc.isDestroyed()) notifyShell(wc, (t) => hostForSession(t.session)?.removeTab(t))
    },
    viewReplaced: (oldWc, newWc, win) => {
      if (trackedTabs.has(oldWc)) {
        trackedTabs.delete(oldWc)
        closedInProfile(oldWc)
        if (!oldWc.isDestroyed()) notifyShell(oldWc, (t) => hostForSession(t.session)?.removeTab(t))
      }
      const host = hostForSession(newWc.session)
      if (win === undefined || host === undefined) return
      trackedTabs.add(newWc)
      openedInProfile(newWc)
      // The library takes a tab it is handed to be the one in front. A view replaced behind the person's back (a tab
      // put to sleep) must not pull the window to it, and the library's own idea of the front tab goes back.
      notifyShell(newWc, (t) => host.addTab(t, win))
      const front = bridge?.services.windows.findTab(newWc)?.window.tabs.activeWebContents()
      if (front === undefined || front === newWc) {
        clearOthers(newWc, win)
        pointToolbarAt(newWc)
      } else if (trackedTabs.has(front)) {
        notifyShell(front, (t) => hostForSession(t.session)?.selectTab(t))
        clearOthers(front, win)
      } else {
        for (const each of allHosts()) each.clearActiveTab(win)
      }
    }
  })

  ElectronChromeExtensions.handleCRXProtocol(shellSession)
}
