// Registers extensions. `afterReady` constructs the electron-chrome-
// extensions library (ADR-0043) on session.defaultSession and publishes
// install/uninstall/enable/list to `ctx.extensions`; `afterWindow` then loads
// every enabled registry entry into it, seeds a new profile and starts the Web
// Store. What `afterReady` published waits for that tail before it acts.
// Listed after `verifierSubsystem` in `../subsystems.ts` -- README.md's Design
// notes say why. The library must exist BEFORE the first loadExtension() call,
// so its own 'extension-loaded' listener sees every extension
// (extension-host.ts's own header).

import { join } from 'node:path'
import { session, webContents } from 'electron'
import type { Session } from 'electron'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { publishExtensions } from '../registry.js'
import { readRegistry } from './registry-runner.js'
import { startsFromDefaultProfile } from '../default-profile/profile-start.js'
import { currentDefaultProfileDir } from '../default-profile/default-profile-dir.js'
import { addDefaultExtensions, addPackageExtension, carriedOffers, refreshBundledExtensions } from './package-extensions.js'
import type { CarriedOffer } from './package-extensions.js'
import { markStartup } from '../startup/startup-marks-runner.js'
import { installFromFile, installFromFolder, type InstallContext, type InstallOutcome, type InstallWhere } from './install-runner.js'
import { setEnabled, uninstall } from './install-lifecycle.js'
import { installFromSite, recordSiteCheck, updateFromSite } from './install-site-runner.js'
import type { SiteCheckOutcome } from './install-site-runner.js'
import type { SiteCrx, SiteInstallOutcome, SiteUpdateOutcome } from './install-site-runner.js'
import { createExtensionInstallPrompt } from './extension-install-prompt.js'
import { clearChromeStorage } from './extension-storage-clear.js'
import { createExtensionHost, createProfileExtensionHost, extensionPagesAroundReload, shellServices } from './extension-host.js'
import { installExtensionPermissionWarningFilter } from './extension-known-permissions.js'
import { startWebStore, type StoreApi } from './store-runner.js'
import { PRIVATE_CHANGE_REASON, PRIVATE_INSTALL_REASON } from './install-private.js'
import { installStoreTestHook } from './store-test-hook.js'
import { installExtensionsInstallTestHook } from './extensions-install-test-hook.js'
import type { InstalledExtension } from './registry.js'
import type { ExtensionPrefsStore } from './extension-prefs.js'
import { createExtensionPrefsStore, prefsFilePath, readPrefsFile } from './extension-prefs-runner.js'
import { createManifestApplier, type ApplyMode, type ApplyResult } from './effective-manifest-runner.js'
import { extensionPageOpen } from './extension-page-open.js'
import { attachExtensionsDnr, getDnrEngine } from './extensions-dnr.js'
import { registerDnrApiHandlers } from './dnr-api.js'
import { installApis, installProfileApis } from './api/install-apis.js'
import { installExtensionMedia } from './extension-media-asker.js'
import { createProfileAttacher, type ProfileAttacher } from './profile-hosts.js'
import { PROFILES, profilePartition } from '../route/site-partition.js'
import { provideCommandKeys } from './api/commands-api.js'
import { installExtensionCommands } from './install-extension-commands.js'
import type { ExtensionCommandKeys } from './extension-commands-runner.js'
import { installDnrWebRequestHandlers } from './dnr-webrequest.js'
import { closeSidePanels } from './side-panel-runner.js'
import { createExtensionCodeGrants } from './extension-code-grants.js'
import { createExtensionEntries } from './extension-entries.js'
import { codeFactsOf } from '../consent/code-grant-facts.js'
import { forgetCodeFiles } from '../verifier/verifier-subsystem.js'
import { indexRevocations } from '../../integrations/revocations.js'
import { bundledRevocations } from '../integrations/bundled-revocations.js'
import { revocationsInForce } from '../integrations/revocation-store.js'
import { revocationOfExtension, turnOffRevokedExtensions } from './revoked-extensions.js'
import type { ReasonFor } from './revoked-extensions.js'

/**
 * Published by `afterReady`, before `afterWindow` has loaded the extensions: every method that installs, changes or
 * reloads an extension, and every store method, waits for that tail and then acts. `list`, `prefs` and `commandKeys` answer
 * at once.
 */
export interface ExtensionsApi {
  readonly installFromFolder: (dir: string, where?: InstallWhere) => Promise<InstallOutcome>
  readonly installFromFile: (filePath: string, where?: InstallWhere) => Promise<InstallOutcome>
  readonly uninstall: (id: string) => Promise<void>
  readonly setEnabled: (id: string, enabled: boolean) => Promise<void>
  readonly list: () => readonly InstalledExtension[]
  /** Downloads, verifies (requiring both the developer's and the Chrome Web
   * Store's own proof) and installs `id` from the store -- the real flow's
   * entry point is `chrome.webstorePrivate.beginInstallWithManifest3` on
   * chromewebstore.google.com's own page (store-runner.ts's `host.installCrx`),
   * reached through the vendored preload; this is also what
   * store-test-hook.ts exposes for an e2e build with no real store page to
   * drive it from. */
  readonly installFromStore: (id: string) => Promise<InstallOutcome>
  /** Checks every store-managed extension for an update now, instead of
   * waiting for the vendored updater's own start/5-hour cadence. */
  readonly checkForUpdates: () => Promise<void>
  /** Installs an update a check held back for consent (registry.ts's
   * `ExtensionUpdater.pendingUpdate`), prompting first. */
  readonly updateFromStore: (id: string) => Promise<InstallOutcome>
  /** Adds the extension a Web3site carries, from the bytes its verified bundle holds, after the install question; the file must be the one the site's declaration pins. */
  readonly installFromSite: (site: SiteCrx, where?: InstallWhere) => Promise<SiteInstallOutcome>
  /** Moves the extension a site's declaration installed to the file the declaration pins now (install-site-runner.ts's `updateFromSite`). */
  readonly updateFromSite: (site: SiteCrx, where?: InstallWhere) => Promise<SiteUpdateOutcome>
  /** Notes on a site-carried extension that its site was looked at. */
  readonly recordSiteCheck: (id: string, result?: string, outcome?: SiteCheckOutcome) => Promise<void>
  /** The extensions the build's package `name` carries in its own files, each with whether the browser holds its copy: what the package's page offers. */
  readonly carriedBy: (name: string) => Promise<readonly CarriedOffer[]>
  /** Adds the extension the build's package `name` carries under the declaration `id`, from the copy a new profile gets, after the install question asked in the tab `where` names. */
  readonly addCarried: (name: string, id: string, where?: InstallWhere) => Promise<InstallOutcome>
  /** What the person chose per extension (pins, grants, site access, shortcuts, overrides). */
  readonly prefs: ExtensionPrefsStore
  /** The keys of the commands extensions declare: what the shortcut dispatcher runs and the shortcuts page lists. */
  readonly commandKeys: ExtensionCommandKeys
  /** Rewrites the extension's loaded manifest from its base and `prefs`, then reloads it:
   * at once for 'now', once no page of it is open for 'quiet'. */
  readonly applyManifest: (id: string, mode: ApplyMode) => Promise<ApplyResult>
  /** Switches off every enabled extension a Web3site carries that the revocation list now names; answers their ids. Run when a newer list is taken. */
  readonly turnOffRevoked: () => Promise<readonly string[]>
  /** Why Orivon turned this extension off, or undefined when the revocation list does not name it. Turning it on is refused while it does. */
  readonly revocationOf: (extension: InstalledExtension) => string | undefined
}

/**
 * Loads every ENABLED entry from `userDataPath`'s registry into
 * `session.defaultSession`. Electron remembers no extension across restarts
 * (registry.ts's own header), so this replays the whole registry at every
 * boot. A single entry's load failure marks nothing, logs the error, and
 * the rest still load -- one damaged install must not strand every other
 * extension unloaded. An extension the revocation list names is left out.
 */
async function loadEnabledExtensions (userDataPath: string, reasonFor: ReasonFor): Promise<void> {
  for (const entry of readRegistry(userDataPath)) {
    if (!entry.enabled) continue
    // One the revocation list names never runs, not even until the pass that switches it off.
    if (revocationOfExtension(reasonFor, entry) !== undefined) continue
    try {
      // Never allowFileAccess: true -- extensions never get file:// access
      // (README.md's Design notes).
      await session.defaultSession.extensions.loadExtension(entry.path, { allowFileAccess: false })
    } catch (error) {
      console.error(`[extensions] failed to load ${entry.id} (${entry.name}) from ${entry.path}: ${String(error)}`)
    }
  }
}

/** Said in place of an install from the store once the extensions could not be loaded or the store could not start. */
const START_FAILED_REASON = 'Extensions could not be started. Restart Orivon and try again.'

function refusingStoreWith (reason: string): StoreApi {
  return {
    installFromStore: async () => ({ installed: false, reason }),
    checkForUpdates: async () => {},
    updateFromStore: async () => ({ installed: false, reason })
  }
}

const refusingStore = refusingStoreWith(PRIVATE_INSTALL_REASON)

/** What `afterReady` leaves for `afterWindow`: loading the person's extensions, seeding a new profile and starting the Web Store. Set by `afterReady`, and undefined where that did not get this far. */
let loadAndStart: (() => Promise<void>) | undefined

let profileRequestHandlers: ((target: Session) => void) | undefined
let profileAttacher: ProfileAttacher | undefined

/**
 * Puts the request rules the loaded extensions hold (`declarativeNetRequest`) on a session a website runs in that has no
 * extension of its own (a plain-http profile, kept in memory). Nothing before the extensions subsystem has started.
 */
export function installExtensionRequestHandlers (target: Session): void {
  profileRequestHandlers?.(target)
}

/**
 * Makes the persistent profile session named `partition` ready for the person's extensions, before the first view is made in
 * it: a library instance of its own and its request rules. A session kept in memory gets the rules only, since Electron loads no
 * extension there. Synchronous; the extensions come with `wakeProfileSession`.
 */
export function prepareProfileSession (target: Session, partition: string, persistable: boolean): void {
  if (persistable) profileAttacher?.prepare(target, partition)
  else installExtensionRequestHandlers(target)
}

/** A view is about to be made in a profile session, or its extensions are wanted: they are on, and the promise settles when they are loaded. Undefined when there is nothing to wait for. */
export function wakeProfileSession (target: Session): Promise<void> | undefined {
  return profileAttacher?.wake(target)
}

/**
 * Both persistent profile sessions, whether or not a website has used them yet this run: an uninstall empties the extension's data
 * in each. A session is made by name, which the route subsystem fits with its controls like any other.
 */
export function profileExtensionSessions (): readonly Session[] {
  return PROFILES.map((profile) => session.fromPartition(profilePartition(profile, true)))
}

export const extensionsSubsystem: Subsystem = {
  name: 'extensions',
  afterReady: async (ctx: SubsystemContext) => {
    // Before the first loadExtension() below (and before install-runner.ts's
    // later ones): extension-known-permissions.ts's own doc says why.
    installExtensionPermissionWarningFilter()

    // ONE '../', not two: the browser is bundled into out/main/index.js
    // (electron.vite.config.ts), so import.meta.dirname is out/main/ for
    // every file's code regardless of its original src/ nesting -- the same
    // reason tabs.ts's own join(import.meta.dirname, '../preload/app.js')
    // has one, not the two its src/main/shell/ nesting might suggest.
    const hostExtensions = createExtensionHost(join(import.meta.dirname, '../preload/extension-api.js'))

    const userDataPath = ctx.app.getPath('userData')

    // Must attach before loadEnabledExtensions() below fires its first
    // 'extension-loaded' (extensions-dnr.ts's own header says why), and the
    // router/webRequest wiring may as well go right alongside it: nothing
    // reaches either before the first extension loads regardless.
    attachExtensionsDnr(session.defaultSession, userDataPath)
    const { onRuleMatched, onTabNavigated } = registerDnrApiHandlers(hostExtensions.getRouter(), hostExtensions, userDataPath, {
      exists: (tabId) => { const tab = webContents.fromId(tabId); return tab != null && !tab.isDestroyed() },
      whenClosed: (tabId, run) => { webContents.fromId(tabId)?.once('destroyed', run) }
    })
    installDnrWebRequestHandlers(session.defaultSession, getDnrEngine, onRuleMatched, onTabNavigated)
    profileRequestHandlers = (target) => { installDnrWebRequestHandlers(target, getDnrEngine, onRuleMatched, onTabNavigated) }

    // A private session begins with the copy of the choices it was given and keeps every change in memory.
    const prefs = ctx.privateSession
      ? createExtensionPrefsStore(null, readPrefsFile(prefsFilePath(userDataPath)))
      : createExtensionPrefsStore(prefsFilePath(userDataPath))
    const manifests = createManifestApplier({ userDataPath, session: session.defaultSession, prefs, isOpen: extensionPageOpen, pages: extensionPagesAroundReload })
    // A private runtime follows too: its registry is its own copy, and a peer that started from a package that mounts
    // itself (the AppImage) is somewhere else than the window that copied it.
    refreshBundledExtensions(userDataPath, currentDefaultProfileDir())
    manifests.applyAtBoot()
    const held = installApis({ host: hostExtensions, session: session.defaultSession, userDataPath, ctx, prefs })
    installExtensionMedia({ ctx, prefs, defaultSession: session.defaultSession })
    profileAttacher = createProfileAttacher({
      defaultSession: session.defaultSession,
      createHost: (target) => createProfileExtensionHost(target, join(import.meta.dirname, '../preload/extension-api.js')),
      installApis: (host, target) => { installProfileApis({ host, session: target, userDataPath, ctx, prefs }, held) },
      userDataPath,
      engine: getDnrEngine,
      tabs: {
        exists: (tabId) => { const tab = webContents.fromId(tabId); return tab != null && !tab.isDestroyed() },
        whenClosed: (tabId, run) => { webContents.fromId(tabId)?.once('destroyed', run) }
      }
    })
    const commandKeys = installExtensionCommands({ prefs, userDataPath })
    provideCommandKeys(commandKeys)

    // Decided at boot, before any file of the profile was opened: an existing profile keeps what it has.
    const seeds = !ctx.privateSession && startsFromDefaultProfile()

    // The revocation list in force at the start, for a start where the registry of integrations was not published (it starts before the extensions); the registry answers whenever it is there.
    const startList = indexRevocations(revocationsInForce(userDataPath, bundledRevocations(), (message) => { console.warn(message) }))
    const reasonFor: ReasonFor = (subject) => ctx.integrations === undefined ? startList.reasonFor(subject) : ctx.integrations.revocationFor(subject)

    const install: InstallContext = { userDataPath, session: session.defaultSession, prompt: createExtensionInstallPrompt(), prefs, privateSession: ctx.privateSession, pinInstalled: () => shellServices()?.settings.get('extensions.pinInstalled') === true, clearExtensionStorage: async (id, target) => { await clearChromeStorage(target ?? session.defaultSession, id) }, profileSessions: profileExtensionSessions, closeSidePanels, codeGrants: createExtensionCodeGrants(() => ctx.broker, () => ctx.standards === undefined ? undefined : codeFactsOf(ctx.standards), undefined, forgetCodeFiles), entries: createExtensionEntries(() => ctx.integrations) }
    const turnOffRevoked = async (): Promise<readonly string[]> => await turnOffRevokedExtensions({ list: () => readRegistry(userDataPath), reasonFor, turnOff: async (id) => { await setEnabled(install, id, false) } })
    const preloadPath = join(import.meta.dirname, '../preload/web-store.js')

    // Settles, and never rejects, with the store the API answers with once `afterWindow` has loaded the extensions and
    // started the store. Every call that installs, changes or reloads an extension waits for it.
    let settle: (store: StoreApi) => void = () => {}
    const loaded = new Promise<StoreApi>((resolve) => { settle = resolve })
    loadAndStart = async () => {
      try {
        // A private runtime loads the registry it was given, which holds only the extensions the person allowed in private
        // windows; every install route refuses there, and the store page's hook still starts (below).
        await loadEnabledExtensions(userDataPath, reasonFor)
        await turnOffRevoked()
        if (seeds) {
          markStartup('extensionsSeedStart')
          await addDefaultExtensions(install, currentDefaultProfileDir())
          markStartup('extensionsSeeded')
        }
        // Started in every runtime: a store tab in a private window must never reach the native
        // `chrome.webstorePrivate`. In a private one installs are denied inside it.
        const started = await startWebStore(install, preloadPath)
        settle(ctx.privateSession ? refusingStore : started)
      } catch (error) {
        settle(refusingStoreWith(START_FAILED_REASON))
        throw error
      }
    }
    const store: StoreApi = {
      installFromStore: async (id) => await (await loaded).installFromStore(id),
      checkForUpdates: async () => { await (await loaded).checkForUpdates() },
      updateFromStore: async (id) => await (await loaded).updateFromStore(id)
    }
    installStoreTestHook(store)
    const extensionsApi: ExtensionsApi = {
      installFromFolder: async (dir, where) => { await loaded; return await installFromFolder(install, dir, where) },
      installFromFile: async (filePath, where) => { await loaded; return await installFromFile(install, filePath, where) },
      uninstall: async (id) => { if (ctx.privateSession) throw new Error(PRIVATE_CHANGE_REASON); await loaded; await uninstall(install, id) },
      setEnabled: async (id, enabled) => {
        if (ctx.privateSession) throw new Error(PRIVATE_CHANGE_REASON)
        await loaded
        const named = enabled ? readRegistry(userDataPath).find((entry) => entry.id === id) : undefined
        const reason = named === undefined ? undefined : revocationOfExtension(reasonFor, named)
        if (reason !== undefined) throw new Error(`Orivon turned this extension off: ${reason}`)
        await setEnabled(install, id, enabled)
      },
      list: () => readRegistry(userDataPath),
      installFromStore: store.installFromStore,
      checkForUpdates: store.checkForUpdates,
      updateFromStore: store.updateFromStore,
      installFromSite: async (site, where) => await installFromSite(install, site, where),
      updateFromSite: async (site, where) => await updateFromSite(install, site, where),
      recordSiteCheck: async (id, result, outcome) => { await recordSiteCheck(install, id, result, outcome) },
      carriedBy: async (name) => ctx.privateSession ? [] : await carriedOffers(userDataPath, currentDefaultProfileDir(), name),
      addCarried: async (name, id, where) => { await loaded; return await addPackageExtension(install, currentDefaultProfileDir(), name, id, where) },
      prefs,
      commandKeys,
      applyManifest: async (id, mode) => { await loaded; return await manifests.applyManifest(id, mode) },
      turnOffRevoked: async () => { await loaded; return await turnOffRevoked() },
      revocationOf: (extension) => revocationOfExtension(reasonFor, extension)
    }
    installExtensionsInstallTestHook(extensionsApi)
    publishExtensions(ctx, extensionsApi)
  },
  afterWindow: async () => {
    await loadAndStart?.()
  }
}
