// What every shell window in this process shares. A store built per window
// would give each its own in-memory copy of one file, and the last to write
// would win.
import { tunnelNameOf } from '../permissions/site-info-tunnel.js'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage, session } from 'electron'
import { askQuestion } from './question/ask-question.js'
import { BookmarkStore } from '../browsing/bookmarks.js'
import { defaultBookmarks } from '../default-profile/default-profile.js'
import { startsFromDefaultProfile } from '../default-profile/profile-start.js'
import { currentDefaultProfileDir } from '../default-profile/default-profile-dir.js'
import { HidApprovals, integrationHidApprovals } from '../devices/hid-approvals.js'
import { openSchemeChoices } from '../scheme-routing/migrate-scheme-choices.js'
import type { SchemeChoices } from '../scheme-routing/scheme-choices.js'
import { SearchEngineStore } from '../browsing/search-engine-store.js'
import { OwnNameStore } from '../own-names/own-name-store.js'
import { InternalPageRegistry } from '../pages/internal-registry.js'
import { heldSettings } from '../settings/settings-file.js'
import { SettingsStore } from '../settings/settings-store.js'
import { isDevEthName } from '../dev/eth-resolver.js'
import type { UpdateOffer } from '../install/app-updates.js'
import { createBrowserUpdate } from '../self-update/update-check-runner.js'
import type { BrowserUpdate } from '../self-update/update-check-runner.js'
import { createMixedScoreClient } from '../browsing/mixed-score-client.js'
import { createProviderMarksLists } from '../browsing/provider-marks-lists.js'
import type { ProviderMarksLists } from '../browsing/provider-marks-lists.js'
import { createScoreFilterLists } from '../browsing/score-filter-lists.js'
import type { ScoreFilterLists } from '../browsing/score-filter-lists.js'
import { FILTER_OFF_SETTING, filterOffIds } from '../browsing/score-filter-switch.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import { netFetchJson } from '../browsing/score-provider-client.js'
import { createScoreSources } from '../integrations/builtins/scores.js'
import type { ScoreSources } from '../integrations/builtins/scores.js'
import { SHELL_PARTITION } from './shell-session.js'
import { isShellUiPage } from './shell-ui-page.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import { hasOwnPartition } from './app-session.js'
import { appOrigin } from './devtools-app-origin.js'
import { HistoryService } from '../history/history-service.js'
import { NullHistoryStore } from '../history/history-store.js'
import { openHistory } from '../history/open-history.js'
import { ProfilesService } from '../launch/profiles-service.js'
import { preferenceFilesOf } from '../install/integration-install-subsystem.js'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import { openVault } from '../passwords/open-vault.js'
import { createPasswordCode } from '../passwords/password-code.js'
import { savedPasswordsSwitch } from '../passwords/saved-passwords-switch.js'
import type { SavedPasswordsSwitch } from '../passwords/saved-passwords-switch.js'
import type { PasswordCode } from '../passwords/password-code.js'
import type { PasswordVault } from '../passwords/vault.js'
import { SiteSettingsStore } from '../site-settings/site-settings-store.js'
import type { Runtime } from '../launch/start-launch.js'
import { devModeEnabled } from '../dev/dev-mode.js'
import { confirmOpenDevTools } from '../devtools/devtools-prompt.js'
import { DevToolsService } from '../devtools/devtools-service.js'
import { createDownloadService } from '../downloads/create-download-service.js'
import type { DownloadService } from '../downloads/download-service.js'
import { CommandBus } from '../shortcuts/command-bus.js'
import { ShortcutService } from '../shortcuts/shortcut-service.js'
import { ShortcutStore } from '../shortcuts/shortcut-store.js'
import { NEW_TAB_BACKGROUND_FILE } from '../newtab/background-image.js'
import { BackgroundStore } from '../newtab/background-store.js'
import { FeaturedStore } from '../newtab/featured-store.js'
import { ZoomService } from '../zoom/zoom-service.js'
import { ZoomStore } from '../zoom/zoom-store.js'
import { ClosedStack } from '../session-restore/closed-stack.js'
import { watchClosedTabs } from '../session-restore/closed-tabs.js'
import { NullSessionStore, SessionStore } from '../session-restore/session-store.js'
import type { SessionLog } from '../session-restore/session-store.js'
import { createLoadedExtensions } from '../extensions/loaded-extensions.js'
import type { LoadedExtensions } from '../extensions/loaded-extensions.js'
import { DropCatcher } from './drop-catcher.js'
import { NativeTabDrag } from './native-tab-drag.js'
import { imageToDataUrl, previewSizeFor, TearDragController } from './tear-drag.js'
import { captureTabPage } from './tab-view.js'
import { WindowRegistry } from './window-registry.js'
import { isTemporaryRoutePartition } from '../route/temporary-routes.js'
import { newTabTunnelLook, pageTunnelLook } from './tunnel-look.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import type { TunnelLook } from '../route/tunnel-mark.js'
import { ADDRESSES } from '../../protocols/address.js'
import type { SubsystemContext } from '../registry.js'
import { webFetchSlot } from '../registry-web-fetch.js'
import type { CallTracker } from '../standards/call-tracker.js'
import { scoreAnswerKeptMs } from '../verifier/test-seam.js'
import { TabLifecycle } from './tab-lifecycle.js'
import { createNetworks } from '../networks/networks-runner.js'
import type { NetworksSource } from '../networks/networks-source.js'
import { KIOSK_FLAG } from '../window-state/kiosk.js'
import { FileWindowStateStore, NullWindowStateStore } from '../window-state/window-state-store.js'
import type { WindowStateStore } from '../window-state/window-state-store.js'

/** How long a press on a tab waits for its page's capture before the drag image is the tab itself. */
const THUMBNAIL_WAIT_MS = 400

export interface ShellServices {
  readonly bookmarks: BookmarkStore
  /** A newer release of Orivon itself: what Settings shows of it, and the question that tells the person (`self-update/`). */
  readonly browserUpdate: BrowserUpdate
  /** The tabs and windows closed, newest first: what Reopen closed tab brings back. In memory. */
  readonly closedTabs: ClosedStack
  readonly commands: CommandBus
  readonly devtools: DevToolsService
  /** The files tabs have downloaded and the ones in progress; a private session keeps the list in memory only. */
  readonly downloads: DownloadService
  /** The extensions loaded in the session pages run in, and when that changes. */
  readonly extensionsLoaded: LoadedExtensions
  readonly history: HistoryService
  /** The USB HID devices the person approved, per app and per site (ADR-0068). */
  readonly hidDevices: HidApprovals
  /** The USB HID devices the person approved for each installed Account, by its principal; in memory in a private session, so they end with it. */
  readonly hidIntegrationDevices: HidApprovals
  /** The app each kind of link opens in, when the person chose one (d-0596). */
  readonly schemeChoices: SchemeChoices
  readonly internalPages: InternalPageRegistry
  /** This process is a private session: it never writes a store file of its own. */
  readonly isPrivate: boolean
  /** This process was started with --orivon-kiosk (window-state/kiosk.ts). Read once, at start. */
  readonly kiosk: boolean
  /** The saved logins; this process's own memory until an encrypted store replaces it. */
  readonly passwords: PasswordVault
  /** The browser's door to `PASSWORD_0_1`: the logins every vault Account holds for a page, and a password read to fill one. */
  readonly passwordCode: PasswordCode
  /** Whether the built-in saved-passwords Account is switched on: off, its logins are neither offered nor filled. */
  readonly savedPasswords: SavedPasswordsSwitch
  readonly profiles: ProfilesService
  /** The open windows, kept in `session.json`; a private session writes nothing. */
  /** The engines a keyword searches: the built-in ones and the person's own; a private session reads the list and never changes it. */
  readonly searchEngines: SearchEngineStore
  /** The ways of writing addresses the person added; a private session reads the list and never changes it. */
  readonly ownNames: OwnNameStore
  readonly session: SessionLog
  readonly settings: SettingsStore
  /** The Web3 Score providers the person has on, mixed, each with one cache for every window. */
  readonly scoreProvider: MixedScoreClient
  readonly scoreSources: ScoreSources
  /** The block lists of the Web3 Score providers that are on, kept for every window and every session. */
  readonly scoreFilters: ScoreFilterLists
  /** The marks the Web3 Score providers publish: how a verdict a provider gave is drawn. */
  readonly scoreMarks: ProviderMarksLists
  /** The updates offered to installed apps at a name, for the key icon; empty until the app-update subsystem has published. */
  readonly updateOffers: {
    readonly pending: (origin: string) => UpdateOffer | undefined
    readonly onChange: (listener: (origin: string) => void) => () => void
  }
  /** What the address bar's tunnel button says about a page; null while the routes are not running or the page is not on the tunnel. */
  readonly tunnel: {
    /** `choice` is the tunnel choice of the tab showing the page. */
    readonly lookOf: (url: string, partition: string | undefined, choice?: TabTunnelChoice) => TunnelLook
    /** The look of a new tab, which shows no website: the tunnel its first address will leave by. */
    readonly newTabLookOf: (choice: TabTunnelChoice | undefined) => TunnelLook
    /** Whether `origin` is an installed app, whose pages keep the app's own tunnel whatever their tab was told. */
    readonly isApp: (origin: string) => boolean
    readonly onChange: (listener: () => void) => () => void
  }
  /** The calls to a standard code that are waiting now, and when that changes; empty until the standards exist. */
  readonly callWaits: Pick<CallTracker, 'list' | 'onChange'>
  /** The nodes Orivon runs on this computer, for the Available networks popup and the dot on its button. */
  readonly networks: NetworksSource
  /** What the person told each site it may do; a private session keeps it in memory. */
  readonly siteSettings: SiteSettingsStore
  readonly shortcuts: ShortcutService
  readonly shortcutStore: ShortcutStore
  /** The floating preview a tab shows once dragged out of its strip, and the mark it leaves on whichever
   * window's strip it is over -- one for the whole process, since only one tab can be mid-drag (tear-drag.ts). */
  readonly tearDrag: TearDragController
  /** The same drag where screen positions are unknown (a native Wayland session): the browser's own drag and
   * drop, with a catcher over every window's page (native-tab-drag.ts). */
  readonly nativeDrag: NativeTabDrag
  /** Every window's tab lifecycle, mirrored here (tab-lifecycle.ts) -- one
   * instance for the whole process, so a subscriber (the extension host)
   * hears every window, not just the one it happened to attach to first. */
  readonly tabLifecycle: TabLifecycle
  readonly windows: WindowRegistry
  /** Where the last-used window was; a private session keeps nothing. */
  readonly windowState: WindowStateStore
  /** The new tab's Featured row for this profile: the pin it was given and what the person hid; memory only in a private session. */
  readonly featured: FeaturedStore
  /** The new tab's picture, a copy in this profile's folder (a private session has its own, copied from the profile that opened it). */
  readonly newTabBackground: BackgroundStore
  readonly zoom: ZoomService
  readonly zoomStore: ZoomStore
}

export function createShellServices (userDataPath: string, runtime: Runtime, ctx: SubsystemContext, platform: NodeJS.Platform = process.platform): ShellServices {
  const shortcutStore = new ShortcutStore(join(userDataPath, 'shortcuts.json'), platform)
  const settings = new SettingsStore(join(userDataPath, 'settings.json'), runtime.launch.kind === 'private' && runtime.launch.tunnel !== undefined ? heldSettings(runtime.launch.tunnel) : undefined)
  const zoomStore = new ZoomStore(join(userDataPath, 'zoom.json'))
  const internalPages = new InternalPageRegistry()
  const windows = new WindowRegistry()
  const tabLifecycle = new TabLifecycle()
  const closedTabs = new ClosedStack()
  // A kiosk runs on the person's own profile but is not their browsing: it records no session, offers none back
  // and starts no other browser.
  const kiosk = app.commandLine.hasSwitch(KIOSK_FLAG.slice(2))
  watchClosedTabs(tabLifecycle, closedTabs)
  // A private session writes down no pages: it never opens a history file at all.
  const openedHistory = runtime.isPrivate ? { store: new NullHistoryStore(), problem: null } : openHistory(join(userDataPath, 'history.db'))
  // It listed the apps a person used and when, for a row of the new tab that is gone; nothing reads it any more. A file
  // Windows still holds open is left for the next start: the shell must come up whatever happens here.
  try {
    rmSync(join(userDataPath, 'app-use.json'), { force: true })
  } catch {}
  const scoreSources = createScoreSources(() => ctx.integrations, () => ctx.integrationInstall?.packageNames)
  /** `look` with the name of its tunnel, for the button's words. */
  const named = (look: TunnelLook): TunnelLook => {
    const name = tunnelNameOf(ctx, look.via)
    return name === undefined ? look : { ...look, name }
  }

  return {
    browserUpdate: createBrowserUpdate({ app, windows, kiosk, isPrivate: runtime.isPrivate, settings, registryDir: runtime.profiles.registryDir }),
    bookmarks: new BookmarkStore(join(userDataPath, 'bookmarks.json'), undefined, undefined, startsFromDefaultProfile() ? () => defaultBookmarks(currentDefaultProfileDir()) : undefined),
    closedTabs,
    commands: new CommandBus(),
    devtools: new DevToolsService(settings, {
      // A security prompt: it must key on the app HOLDING GRANTS (ADR-0044)
      // or being cache-served, never on whether its tab happens to sit in
      // its own partition -- a granted origin served from the network runs
      // in the shared default session, same as every other site.
      appOf: (contents) => {
        const origin = appOrigin(originFromUrl, contents)
        if (origin === null) return null
        const isApp = ctx.broker?.app.hasGrantsSync(origin) === true || isOriginServedFromCacheSync(origin)
        if (!isApp) return null
        return { key: origin, label: origin }
      },
      isShellPage: (contents) => isShellUiPage(contents, internalPages, session.fromPartition(SHELL_PARTITION)),
      developerMode: devModeEnabled,
      confirm: confirmOpenDevTools
    }),
    downloads: createDownloadService(userDataPath, runtime.isPrivate, settings),
    extensionsLoaded: createLoadedExtensions(session.defaultSession),
    featured: new FeaturedStore(runtime.isPrivate ? null : join(userDataPath, 'new-tab.json')),
    newTabBackground: new BackgroundStore(join(userDataPath, NEW_TAB_BACKGROUND_FILE), settings),
    history: new HistoryService(openedHistory.store, settings, openedHistory.problem, Date.now, (from, to) => { closedTabs.forgetBetween(from, to); webFetchSlot.get(ctx)?.forgetReads(from, to) }),
    hidDevices: new HidApprovals(runtime.isPrivate ? null : join(userDataPath, 'hid-devices.json')),
    hidIntegrationDevices: integrationHidApprovals(userDataPath, runtime.isPrivate),
    schemeChoices: openSchemeChoices(userDataPath, runtime.isPrivate, ctx.integrations),
    internalPages,
    isPrivate: runtime.isPrivate,
    kiosk,
    passwords: openVault({ path: join(userDataPath, 'passwords.json'), isPrivate: runtime.isPrivate, storage: devPasswordStorage() ?? safeStorage }),
    passwordCode: createPasswordCode(() => ctx.standards?.router),
    savedPasswords: savedPasswordsSwitch(() => ctx.integrations),
    profiles: new ProfilesService(runtime, undefined, kiosk, preferenceFilesOf, { defaultKind: () => String(settings.get('network.route.kind')), say: (message) => { void askQuestion({}, { kind: 'notice', title: 'No private window was opened', message, buttons: ['OK'], cancelId: 0 }).catch((error: unknown) => { console.error('[private] saying why no window opened failed:', error) }) } }),
    searchEngines: new SearchEngineStore(join(userDataPath, 'search-engines.json'), { readOnly: runtime.isPrivate, seedsFile: join(currentDefaultProfileDir(), 'site-engines.json') }),
    ownNames: new OwnNameStore(join(userDataPath, 'own-names.json'), { readOnly: runtime.isPrivate }),
    session: runtime.isPrivate || kiosk ? new NullSessionStore() : new SessionStore(join(userDataPath, 'session.json')),
    settings,
    scoreSources,
    scoreFilters: createScoreFilterLists({ sources: scoreSources.list, off: () => filterOffIds(settings.get(FILTER_OFF_SETTING)), isDevEthName, fetchJson: async (url) => await netFetchJson(url) }),
    scoreMarks: createProviderMarksLists({ sources: scoreSources.list, isDevEthName, fetchJson: async (url) => await netFetchJson(url) }),
    scoreProvider: createMixedScoreClient({ sources: scoreSources.list, mixOn: () => settings.get('web3.scoreMix'), isDevEthName, fetchJson: netFetchJson, answerKeptMs: scoreAnswerKeptMs() }),
    updateOffers: {
      pending: (origin) => ctx.appUpdates?.pending(origin),
      onChange: (listener) => ctx.appUpdates?.onChange(listener) ?? (() => {})
    },
    tunnel: {
      lookOf: (url, partition, choice) => {
        const origin = originFromUrl(url)
        const routes = ctx.routes
        if (origin === null || routes === undefined) return { mark: null, via: null }
        // The session a page runs in decides how it leaves, not only its own origin: a popup adopted into an app's session goes where the app does.
        const holder = partition === undefined ? session.defaultSession : session.fromPartition(partition)
        return named(pageTunnelLook(routes, { origin, holder, temporary: isTemporaryRoutePartition(partition), choice }))
      },
      newTabLookOf: (choice) => ctx.routes === undefined ? { mark: null, via: null } : named(newTabTunnelLook(ctx.routes, choice)),
      isApp: hasOwnPartition,
      onChange: (listener) => ctx.routes?.hub.onChange(() => { listener() }) ?? (() => {})
    },
    callWaits: {
      list: () => ctx.standards?.tracker.list() ?? [],
      onChange: (listener) => ctx.standards?.tracker.onChange(listener) ?? (() => {})
    },
    networks: createNetworks(settings, ctx),
    siteSettings: new SiteSettingsStore(runtime.isPrivate ? null : join(userDataPath, 'site-settings.json')),
    shortcuts: new ShortcutService(shortcutStore, platform),
    shortcutStore,
    tearDrag: new TearDragController(() => windows.all()),
    nativeDrag: new NativeTabDrag({
      windows: () => windows.all(),
      clock: { after: (ms, fn) => { const timer = setTimeout(fn, ms); return () => { clearTimeout(timer) } } },
      catcher: (window, hooks) => new DropCatcher(window.window, window.chromeHeight, import.meta.dirname, hooks),
      thumbnail: async (source, tabId) => {
        const { width, height } = source.window.getContentBounds()
        // A page that is not on screen may never answer a capture.
        const image = await Promise.race([captureTabPage(source.tabs.liveWebContents(tabId)), new Promise<null>((resolve) => { setTimeout(resolve, THUMBNAIL_WAIT_MS, null) })])
        return imageToDataUrl(image, previewSizeFor(width, height))
      }
    }),
    tabLifecycle,
    windows,
    windowState: runtime.isPrivate ? new NullWindowStateStore() : new FileWindowStateStore(join(userDataPath, 'window-state.json')),
    zoom: new ZoomService(zoomStore, settings),
    zoomStore
  }
}
