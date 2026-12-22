// Brings the shell's own pages to life once the shared services exist: the
// channel they speak on, and the changes they hear about while open.
import { app, session, shell } from 'electron'
import { copyAddressesLogged, copyAddressLogged } from '../os/address-clipboard-runner.js'
import { allLocalPartitions } from '../local-files/partition.js'
import type { ShellServices } from '../shell/shell-services.js'
import { extensionsDomain } from '../extensions/extensions-domain.js'
import { extensionHost } from '../extensions/extension-host.js'
import { addressBadgesOf } from '../integrations/address-badges.js'
import { detailDeps } from '../integrations/detail-deps.js'
import { unpackedDeps } from '../unpacked/unpacked-deps.js'
import { keptByNamedRecord } from '../integrations/held-principal.js'
import { carriedOriginsOf } from '../integrations/listed-origins.js'
import { setAsideKept } from '../integrations/kept-set-aside.js'
import { keptSetAsideDeps } from '../integrations/kept-set-aside-deps.js'
import type { Principal } from '../../broker/policy/principal.js'
import { loadOrderFacts, watchLoadOrder } from '../integrations/builtins/loading.js'
import { dialogCallerFor } from '../install/dialog-caller.js'
import { askCaller } from '../consent/ask-caller.js'
import { seatedCryptoReplace } from '../wallet/crypto-replace-seat.js'
import { dashboardCommands } from '../newtab/dashboard-commands.js'
import { replaceUsesFor } from '../integrations/replace-uses-wiring.js'
import { isTurnedOff, turnedOffReason } from '../integrations/turned-off.js'
import { integrationsDomain } from '../integrations/integrations-domain.js'
import { integrationMarkFacts } from '../integrations/integration-marks.js'
import { startIntegrationVerdicts } from '../integrations/start-integration-verdicts.js'
import { livePaymentRules } from '../payments/payments-subsystem.js'
import { librariesFacts } from '../libraries/library-rows.js'
import { FILTER_OFF_SETTING, filterOffIds, withFilterSwitch } from '../browsing/score-filter-switch.js'
import { listNote } from '../../trust/filter-words.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { readExtensionFacts } from '../extensions/extensions-view-runner.js'
import { pickExtensionFile, pickExtensionFolder } from '../extensions/extensions-picker-runner.js'
import { secureDnsAnswering } from '../privacy/install-privacy-net.js'
import { searchEnginesDomain } from '../browsing/search-engines-domain.js'
import { settingsDomain } from '../settings/settings-domain.js'
import { startupDomain } from '../startup/startup-domain.js'
import { afterStartTail } from './after-start-tail.js'
import { shortcutsDomain } from '../shortcuts/shortcuts-domain.js'
import { pagesDomain } from './pages-domain.js'
import { appsDomain } from '../permissions/apps-domain.js'
import { budgetSettings } from '../standards/budget-rows.js'
import { siteThroughSettings } from '../standards/site-through-settings.js'
import { thirdPartyTunnelView } from '../permissions/site-info.js'
import { THIRD_PARTY_PROFILE_ORIGIN } from '../route/route-hub.js'
import { web3siteDataDomainFor } from '../web3site-data/web3site-data-runner.js'
import { createAppSwitches } from '../permissions/app-switches.js'
import { installedBareWorkerConsent } from '../consent/bare-worker-consent.js'
import { announceEntryChange } from '../app-setup/entry-changes.js'
import { scoreLevelOverrideFor } from '../dev/score-levels.js'
import { softeningFromContext } from '../consent/score-softening.js'
import type { AppRoutes } from '../permissions/apps-domain.js'
import { probeSocks5 } from '../../broker/route/socks5-probe.js'
import { activeTunnelFailing, routeDomain } from '../route/route-domain.js'
import { foundDomains } from '../route/tunnel-domains-subsystem.js'
import { forgetChoicesWhenGrantEnds } from '../scheme-routing/grant-watch.js'
import { identityKeyStorage } from '../keyring/electron-keychain.js'
import { forgetKeptProvenance } from '../verifier/kept-provenance.js'
import { forgetNameSchemes, forgetNodeData, loadChoices, onVerifierChange, siteDataForgotten, verifierView } from '../verifier/verifier-subsystem.js'
import { web3Domain } from '../verifier/web3-domain.js'
import { registerSwarmPackage } from '../../packages/swarm/main/index.js'
import { knownSiteOwners } from './known-site-owners.js'
import { appDomain } from './app-domain.js'
import { telemetryDomain } from './telemetry-domain.js'
import { problemReportPath } from '../diagnostics/problem-hook.js'
import { reportDomainFor } from '../diagnostics/report-runner.js'
import { hostedChannelsOf } from '../standards/hosted-providers.js'
import { modelsDomainFor } from '../standards/models-runner.js'
import { defaultBrowserHost } from '../os/default-browser-runner.js'
import { osDomain } from '../os/os-domain.js'
import { schemeAppDomainFor } from '../os/scheme-app-runner.js'
import { answerOfOffer, updatesDomain } from '../self-update/updates-domain.js'
import { isStoreInstall } from '../os/windows-store.js'
import { onTelemetryChanged } from '../../telemetry/runner.js'
import { profilesDomain } from '../launch/profiles-domain.js'
import { historyDomain } from '../history/history-domain.js'
import { bookmarksDomain } from '../browsing/bookmarks-domain.js'
import { commandById } from '../shortcuts/commands.js'
import { exportBookmarksToFile } from '../browsing/bookmarks-export-runner.js'
import { openAll, openBookmark } from '../shell/bookmarks-bar/open-bookmark.js'
import { importDomain } from '../import/import-domain.js'
import { importHost } from '../import/import-host.js'
import { throttleChanges } from '../downloads/change-throttle.js'
import { downloadsDomain } from '../downloads/downloads-domain.js'
import { backgroundDomain } from '../newtab/background-domain.js'
import { pickOpenFile } from '../shell/file-dialogs.js'
import { downloadsHost } from '../downloads/folder-runner.js'
import { infoDomain } from '../info/about-domain.js'
import { copyToClipboard, readAboutFacts, readGpu } from '../info/about-runner.js'
import { runningRelease } from '../info/running-release.js'
import { tasksDomain } from '../info/tasks-domain.js'
import { endProcess, focusTab, listTasks } from '../info/tasks-runner.js'
import type { TasksEnv } from '../info/tasks-runner.js'
import { passwordsDomainFor } from '../passwords/passwords-runner.js'
import { walletDomainFor, watchWallet } from '../wallet/wallet-domain-runner.js'
import { graphicsDomain } from '../graphics/graphics-domain.js'
import { x11VulkanOffer } from '../graphics/x11-vulkan-runner.js'
import { privacyDomain } from '../privacy/privacy-domain.js'
import { readerDomain } from '../reader/reader-domain.js'
import { readerArticles } from '../reader/reader-store.js'
import { siteDataDomain } from '../privacy/site-data-domain.js'
import { localFilesDomain } from '../privacy/local-files-domain.js'
import { deleteLocalFileData } from '../local-files/delete-local-file-data.js'
import { localFileApps } from '../local-files/local-file-apps.js'
import { declinedApps } from '../install/declined-apps.js'
import { LOCAL_FILES_PARTITION } from '../local-files/partition.js'
import { siteSettingsControllerFor } from '../site-settings/site-settings-runner.js'
import { createDeviceRows } from '../devices/hid-rows.js'
import { forgetDevicesWhenGrantEnds, forgetIntegrationDevicesWhenGrantEnds } from '../devices/hid-grant-watch.js'
import { forgetRoutesOfGoneApps } from '../route/forget-watch.js'
import { forgetMirroredSites } from '../route/cookie-mirror/mirror-forget.js'
import { forgetNameLookups } from '../route/name-relay/lookup-forget.js'
import { profilePartitionsToClear } from '../route/site-partition.js'
import { NYM_SWITCHED_OFF } from '../route/nym-subsystem.js'
import { madeSiteSessions } from '../route/site-routes.js'
import { isRegisteredAppOrigin } from '../site-settings/app-origin.js'
import { isWebOrigin } from '../site-settings/site-settings-controller.js'
import { resetAllSiteSettings, sitesDomain } from '../site-settings/sites-domain.js'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import { knownIcon } from '../history/favicon-host.js'
import { relayableOrigins } from '../verifier/shell-serves.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { createPermissionsController, displayableName } from '../permissions/permissions.js'
import type { SubsystemContext } from '../registry.js'
import { modelsSlot } from '../registry-models.js'
import { webFetchSlot } from '../registry-web-fetch.js'
import { hasRunner, openRunnerSheet } from '../integration-host/runner-sheet.js'
import { packageGuiDomainFor } from '../integration-host/package-gui-runner.js'
import { createConfirmPanelSource } from '../integration-host/confirm-panel.js'
import { openAccountSetup, setupAccounts } from '../integration-host/account-setup.js'
import { setConfirmPanelSource } from '../shell/confirm-sheet/panel-seam.js'
import type { RunnerSheetDeps } from '../integration-host/runner-sheet.js'
import { domainsBuiltLater, registerInternalIpc } from './internal-ipc.js'
import { cleanOrphanedAppPartitions } from './orphaned-app-partitions.js'
import { accountSetupDepsFor } from './account-setup-deps.js'
import { aboutDomain } from './build-domain.js'
import { internalSession } from './internal-session.js'
import { walletServices } from '../wallet/wallet-subsystem.js'

export interface InternalPagesStarted {
  /** Builds the table of domains the channel answers from; calls made before it wait for it. Once: the start runs it after the first window. */
  readonly buildDomains: () => void
  /** Clears the app partitions of origins that hold a grant and no app; never rejects. */
  readonly cleanOrphanedAppPartitions: () => Promise<void>
}

/** Once per process. */
export function startInternalPages (services: ShellServices, ctx: SubsystemContext): InternalPagesStarted {
  const softeningFor = softeningFromContext(ctx, scoreLevelOverrideFor)
  const permissions = createPermissionsController(ctx, softeningFor)
  const siteSettings = siteSettingsControllerFor(services, ctx)
  const appSwitches = createAppSwitches(ctx, softeningFor, announceEntryChange, installedBareWorkerConsent)
  // An app's devices are listed under Settings, Web3sites; a website's are under Sites; the origin decides which (ADR-0068).
  // An app not opened this session is still an app: its record on disk says so.
  const deviceRows = createDeviceRows(services.hidDevices, (origin) =>
    isWebOrigin(origin) && !isRegisteredAppOrigin(ctx, origin) && ctx.broker?.app.persistedAppsSync().some((app) => app.origin === origin) !== true)
  if (ctx.extensions === undefined) {
    throw new Error('startInternalPages requires ctx.extensions -- check extensionsSubsystem\'s position in subsystems.ts')
  }
  const extensions = ctx.extensions
  if (ctx.integrations === undefined) throw new Error('startInternalPages requires ctx.integrations -- check integrationsSubsystem\'s position in subsystems.ts')
  const integrations = ctx.integrations
  // The default tunnel Make default sets is written through the settings store, the function the Settings page's own control calls.
  const replaceUses = replaceUsesFor(ctx, integrations, (kind) => services.settings.set('network.route.kind', kind))
  const health = ctx.integrationHealth
  registerSwarmPackage({ isPrivate: services.profiles.isPrivate, folder: app.getPath('userData'), broker: () => ctx.broker, integrations, rowCarries: () => ctx.integrationInstall?.rowCarries ?? [], feedOwners: knownSiteOwners({ origins: () => ctx.broker?.app.grantedSitesSync() ?? [], integrations }) })
  const integrationsChanged = (): void => { services.internalPages.publish('integrations.changed', undefined, ['settings', 'package-gui']) }
  // What the Web3 Score providers say of each integration: a report reads it, a row wears its mark, and an answer or a set of marks that changes a mark redraws the page.
  const integrationMarks = integrationMarkFacts(startIntegrationVerdicts(integrations, services.scoreProvider, integrationsChanged), services.scoreMarks.lookup)
  services.scoreMarks.onChange(integrationsChanged)
  const routes = ctx.routes
  if (routes === undefined) throw new Error('startInternalPages requires ctx.routes -- check routeSubsystem\'s position in subsystems.ts')
  // The host is published after the pages start, so it is read when a runner is asked about or opened.
  const runnerDeps = (): RunnerSheetDeps | undefined => {
    const host = ctx.integrationHost
    return host === undefined ? undefined : { integrations, start: host.start, lifetime: host.lifetime, tunnelOf: (target) => routes.controller.tunnelOf(target) }
  }
  // The sheet that confirms a signature draws the signing Account's panel through this; it asks the registry each time, and the host is published after the pages start.
  setConfirmPanelSource(createConfirmPanelSource(() => {
    const host = ctx.integrationHost
    return host === undefined ? undefined : { integrations, carried: carriedOriginsOf(ctx), start: host.start, tunnelOf: (target) => routes.controller.tunnelOf(target), broker: () => ctx.broker, limiter: host.limiter }
  }))
  // The setup of an installed Account: the sheet that draws its panel, and the page's redraw when its accounts change.
  const accountSetup = accountSetupDepsFor(ctx, integrations, integrationsChanged)
  // An app can be routed once there is a proxy and its files are held here: its updates are not checked while routed, which a first visit has no pin to skip.
  const routeSwitch = routes.routeSwitch
  const appRoutes: AppRoutes = {
    stateOf: (origin) => routes.hub.state(origin),
    kindOf: (origin) => routes.hub.kindOf(origin) ?? null,
    integration: () => thirdPartyTunnelView(routes.activeTunnel()),
    unreadable: () => routes.hub.unreadable(),
    blockedFor: (origin, kind) => {
      const blocked = routeSwitch.blockedFor(origin, kind)
      if (blocked === 'local') return 'not-cached'
      const nym = routes.nym.state()
      return blocked ?? (kind === 'nym' && nym.state === 'unavailable' && nym.reason === NYM_SWITCHED_OFF ? 'nym-off' : undefined)
    },
    set: (origin, kind) => routeSwitch.choose(origin, kind)
  }
  const tasksEnv: TasksEnv = {
    windows: services.windows,
    extensionName: (id) => extensions.list().find((entry) => entry.id === id)?.name
  }
  // The table is built when the start asks (`buildDomains`); the channel exists from here, and nothing below waits for the table.
  const later = domainsBuiltLater(() => ({
    settings: settingsDomain(services.settings, {
      // 'Your own picture' is a choice only once a picture is held: the Settings page asks for one first, and main does not take its word for it.
      refuses: (key, value) => key === 'appearance.newTabBackground' && value === 'custom' ? services.newTabBackground.hasUsableCopy().then((has) => !has) : undefined
    }),
    searchEngines: searchEnginesDomain(services.searchEngines, services.settings, { isPrivate: services.isPrivate }),
    shortcuts: shortcutsDomain(services.shortcuts),
    startup: startupDomain(services.windows),
    bookmarks: bookmarksDomain(services.bookmarks, {
      isPrivate: services.isPrivate,
      windowOf: (contents) => services.windows.findTab(contents)?.window,
      open: (window, id, disposition) => openBookmark({ window, services }, id, disposition),
      openAll: (window, id) => openAll({ window, services }, id),
      copyAddresses: copyAddressesLogged,
      importAvailable: () => commandById('import.open')?.pending !== true,
      runImport: (window) => { services.commands.run('import.open', window) },
      exportFile: exportBookmarksToFile
    }),
    history: historyDomain(services.history, { windows: services.windows, commands: services.commands, closedTabs: services.closedTabs, copyAddress: copyAddressLogged }, () => addressBadgesOf(integrations.entries(), (entry) => turnedOffReason(integrations, entry))),
    import: importDomain(importHost(services, (phase) => { services.internalPages.publish('import.progress', phase, ['import']) })),
    downloads: downloadsDomain(services.downloads, downloadsHost(services)),
    newTabBackground: backgroundDomain(services.newTabBackground, {
      pick: async (contents) => await pickOpenFile(services.windows.findOwner(contents)?.window, {
        title: 'Choose a picture for the new tab',
        filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }, { name: 'All files', extensions: ['*'] }]
      })
    }),
    info: infoDomain({
      facts: () => readAboutFacts(services.settings, services.isPrivate),
      gpu: async () => await readGpu(services.isPrivate, services.settings.get('sites.webgpu') === 'block'),
      copy: copyToClipboard,
      release: () => runningRelease(app.getVersion())
    }),
    profiles: profilesDomain(services.profiles),
    graphics: graphicsDomain(x11VulkanOffer),
    reader: readerDomain({
      articles: readerArticles,
      settings: services.settings,
      ownerOf: (contents) => {
        const found = services.windows.findTab(contents)
        const record = found === null ? undefined : found.window.tabs.record(found.tabId)
        return found === null || record === undefined ? undefined : { key: record, tabs: found.window.tabs, tabId: found.tabId, print: () => { services.commands.run('page.print', found.window) } }
      }
    }),
    integrations: afterStartTail(integrationsDomain({
      service: integrations,
      modules: OFFICIAL_MODULES,
      runner: {
        has: (id) => { const deps = runnerDeps(); return deps !== undefined && hasRunner(deps, id) },
        open: async (id, caller) => {
          const deps = runnerDeps()
          const found = services.windows.findTab(caller.contents)
          if (deps === undefined || found === null) return { ok: false, reason: 'unavailable' }
          const opened = await openRunnerSheet(deps, found, id)
          return opened.ok ? { ok: true } : { ok: false, reason: opened.reason, ...(opened.detail === undefined ? {} : { detail: opened.detail }) }
        }
      },
      accountSetup: { accounts: async (id) => await setupAccounts(accountSetup, id), open: (id, caller) => openAccountSetup(accountSetup, caller.contents, id) },
      revocationOf: (entry) => turnedOffReason(integrations, entry),
      linkChosen: (scheme) => { services.schemeChoices.supersede(scheme) },
      setAside: async (origin) => await setAsideKept(keptSetAsideDeps(ctx), origin, { release: true }),
      iconsOf: async (entries) => await ctx.integrationInstall?.icons.urlsFor(entries) ?? new Map(),
      paymentRules: livePaymentRules,
      ask: async (caller, spec) => await askCaller(dialogCallerFor(caller.contents, (sender) => ctx.windowForSender?.(sender as never)), spec),
      scoreMix: { get: () => services.settings.get('web3.scoreMix'), set: (on) => services.settings.set('web3.scoreMix', on).ok },
      agentSwitch: { get: () => services.settings.get('ai.agent'), set: (on) => services.settings.set('ai.agent', on).ok },
      browserTunnel: () => ({ everywhere: routes.everywhere(), kind: routes.defaultKind() }),
      scoreFilters: {
        isOn: (id) => !filterOffIds(services.settings.get(FILTER_OFF_SETTING)).has(id),
        set: (id, on) => {
          const next = withFilterSwitch(services.settings.get(FILTER_OFF_SETTING), id, on)
          return next !== undefined && services.settings.set(FILTER_OFF_SETTING, next).ok
        },
        noteOf: (id) => listNote(services.scoreFilters.status(id))
      },
      extensions: { setEnabled: (id, on) => extensions.setEnabled(id, on), uninstall: (id) => extensions.uninstall(id) },
      // Read at call time: the install and the catalogue are published in afterReady, after this runs.
      remove: async (id) => {
        const install = ctx.integrationInstall
        return install === undefined ? { ok: false, reason: 'unavailable' } : await install.remove(id)
      },
      installFrom: async (address, caller) => {
        const install = ctx.integrationInstall
        if (install === undefined) return { ok: false, reason: 'unavailable' }
        return await install.installFrom(address, dialogCallerFor(caller.contents, (sender) => ctx.windowForSender?.(sender as never)))
      },
      // The extension install question is drawn in the tab of the package's page; declining it is no failure.
      addCarried: async (carrier, id, caller) => {
        const install = ctx.integrationInstall
        if (install === undefined) return { ok: false, reason: 'unavailable' }
        const added = await install.addOne(carrier.origin, id, dialogCallerFor(caller.contents, (sender) => ctx.windowForSender?.(sender as never)))
        return added.outcome === 'refused' ? { ok: false, reason: 'failed', ...(added.words === undefined ? {} : { detail: added.words }) } : { ok: true }
      },
      useDashboard: dashboardCommands({
        service: integrations,
        dashboard: () => ctx.dashboard,
        broker: () => ctx.broker,
        ask: async (caller, spec) => await askCaller(dialogCallerFor(caller.contents, (sender) => ctx.windowForSender?.(sender as never)), spec),
        turnedOff: (entry) => isTurnedOff(integrations, entry)
      }).use,
      useCrypto: async (ref, caller) => {
        const replace = seatedCryptoReplace()
        if (replace === undefined) return { ok: false, reason: 'unavailable' }
        return await replace.use(ref, async (spec) => await askCaller(dialogCallerFor(caller.contents, (sender) => ctx.windowForSender?.(sender as never)), spec))
      },
      ...replaceUses,
      findOne: (code) => { ctx.catalogue?.findOne(code).catch((error: unknown) => { console.error('[integrations] could not open the sheet that finds a provider:', error) }) },
      // The sheet opens in the tab of the Integrations page that asked; the catalogues are published after the pages start, so they are read at the press.
      findSource: (recordType, caller) => { ctx.catalogue?.findSource(recordType, dialogCallerFor(caller.contents)).catch((error: unknown) => { console.error('[integrations] the sheet that finds a source failed:', error) }) },
      openReport: (path, caller) => { services.windows.findOwner(caller.contents)?.tabs.openInternal('report', path) },
      showFile: (path) => { shell.showItemInFolder(path) },
      ...(health === undefined ? {} : { healthOf: health.healthOf }),
      carriedOrigin: carriedOriginsOf(ctx),
      marks: integrationMarks,
      found: foundDomains,
      // Read at each ask: the install publishes it after these pages start, where the loader, the broker, the standards and the registry did.
      resolverRows: () => ctx.integrationInstall?.resolverRows,
      ...librariesFacts(ctx),
      ...detailDeps(ctx),
      ...unpackedDeps(ctx, services)
    }), async () => await ctx.integrationInstall?.putBack),
    pages: pagesDomain(services.windows),
    // The channels of the hosts are published after the pages start, so the standards' hub is read at each opening.
    packageGui: afterStartTail(packageGuiDomainFor(ctx, services, () => ctx.standards === undefined ? undefined : hostedChannelsOf(ctx.standards)), async () => await ctx.integrationInstall?.putBack),
    passwords: passwordsDomainFor(services),
    wallet: walletDomainFor(ctx, services),
    extensions: extensionsDomain({
      extensions,
      prefs: extensions.prefs,
      host: extensionHost,
      shell: services,
      isPrivate: services.isPrivate,
      readFacts: readExtensionFacts,
      developerModeEnabled: () => services.settings.get('extensions.developerMode'),
      pickFolder: async (page) => await pickExtensionFolder(services.windows.findOwner(page)?.window),
      pickFile: async (page) => await pickExtensionFile(services.windows.findOwner(page)?.window),
      notify: () => { services.internalPages.publish('extensions.changed', undefined, ['settings']) }
    }),
    privacy: afterStartTail(privacyDomain(services.history, services.zoomStore, {
      history: services.history,
      zoom: services.zoomStore,
      siteSettings: { resetAll: () => { resetAllSiteSettings(siteSettings, deviceRows) } },
      websites: session.defaultSession,
      localFiles: () => allLocalPartitions().map((partition) => session.fromPartition(partition)),
      // A website with a tunnel setting keeps its storage in a profile, which the shared session's clearing never reaches; a profile session nothing has made is not created to be cleared.
      siteSessions: () => profilePartitionsToClear((profile) => routes.store.apart(profile).length > 0, madeSiteSessions()).map((partition) => session.fromPartition(partition)),
      // The allowed apps that run where websites run: their data is in the sessions above, under their origin, apart from the websites'.
      appOrigins: relayableOrigins,
      // Every CACHE-SERVED app has a partition registered, which holds what the app stored there: all of it for an app with its own
      // partition, and what an earlier run left for one that now runs in the websites' sessions.
      // A granted-without-install app has none, and calling session.fromPartition on it would only mint a fresh, never-used,
      // empty partition for each -- ADR-0018's own warning against probing session.fromPartition speculatively.
      appSessions: async () => (await permissions.list())
        .filter((app) => isOriginServedFromCacheSync(app.origin))
        .map((app) => session.fromPartition(partitionFor(app.origin))),
      forgetNameSchemes,
      // The held answers go whether or not the forget could be finished: a forget written down for later leaves them as stale as one made.
      forgetLoadChoices: () => { try { loadChoices().forgetAll() } finally { siteDataForgotten() } },
      // Thrown rather than skipped: with no broker the grants were not forgotten, and the page must say so.
      forgetCodeGrants: async () => {
        if (ctx.broker === undefined) throw new Error('the broker is not published')
        await ctx.broker.forgetAllSiteCodeGrants()
      },
      // Sites only; throws when the address choices could not be kept, which the page then names.
      forgetWalletConnections: () => { walletServices()?.connections.forgetAllSites() },
      walletConnectionsBlocked: () => walletServices()?.connections.unread()?.kind === 'file',
      forgetAccountSpecificGrants: () => { walletServices()?.accountSpecific.forgetAll((principal) => keptByNamedRecord(integrations, principal as Principal)) },
      forgetOnTheFly: async () => { await ctx.onTheFly?.forgetAll() },
      forgetKeptVersions: () => { ctx.integrationInstall?.updates?.forgetAllKept() },
      endOnTheFlyHosts: async () => { await ctx.onTheFly?.endAll() },
      forgetNameLookups,
      forgetNodeData,
      forgetEarnedLevels: () => { forgetKeptProvenance(); services.scoreProvider.forget() },
      forgetMirroredSites,
      now: Date.now
    }, secureDnsAnswering)),
    sites: afterStartTail(sitesDomain(siteSettings, { isPrivate: services.isPrivate, devices: deviceRows, declinedApps: { list: () => declinedApps()?.list() ?? [], remove: (origin) => declinedApps()?.remove(origin) === true } })),
    siteData: siteDataDomain(() => session.defaultSession, undefined, (origins) => { for (const origin of origins) { modelsSlot.get(ctx)?.forgetCallsOf(origin); webFetchSlot.get(ctx)?.forgetSite(origin) } }),
    localFileData: localFilesDomain({
      list: () => localFileApps()?.list() ?? [],
      deleteFile: async (key) => await deleteLocalFileData({ broker: ctx.broker, userDataPath: app.getPath('userData'), clearPartition: async (partition) => { await session.fromPartition(partition).clearData() } }, key),
      clearShared: async () => { await session.fromPartition(LOCAL_FILES_PARTITION).clearData() }
    }),
    apps: afterStartTail(appsDomain({ permissions, switches: appSwitches, devices: deviceRows, links: services.schemeChoices, userDataPath: app.getPath('userData'), identity: identityKeyStorage, routes: appRoutes, keptOffline: async (origin) => { const pin = await ctx.loader?.pinFor(origin); return pin === null || pin === undefined ? null : { version: pin.version, pinnedAt: pin.pinnedAt } }, iconFor: (address) => services.history.remembering ? knownIcon(services.history, address) : null, keptName: async (origin) => displayableName((await ctx.loader?.manifestFor(origin))?.name) ?? null, pinnedOrigins: async () => await nodeLoaderStorage(app.getPath('userData')).listPinnedOrigins(), budgets: budgetSettings(() => ctx.broker, (code) => ctx.standards?.view.describe(code)?.title), throughBudgets: siteThroughSettings(ctx), changed: announceEntryChange })),
    web3siteData: afterStartTail(web3siteDataDomainFor(services, ctx, appSwitches)),
    route: afterStartTail(routeDomain({ proxy: () => services.settings.get('network.route.proxy'), kind: () => services.settings.get('network.route.kind'), probe: probeSocks5, nym: routes.nym, routeSwitch: routes.routeSwitch, settingsUnreadable: () => services.settings.fileUnreadable(), heldToNym: () => ctx.privateTunnel === 'nym', thirdParty: () => thirdPartyTunnelView(routes.activeTunnel()), thirdPartyFailing: () => activeTunnelFailing(() => integrations.entries(), health === undefined ? undefined : (entry) => health.healthOf(entry), routes.activeTunnel()), removed: () => routes.routeSwitch.fallback(), carrier: () => routes.hub.kindOf(THIRD_PARTY_PROFILE_ORIGIN) === 'socks5' ? 'socks5' : 'nym' })),
    web3: web3Domain({
      loadOrder: () => loadOrderFacts(integrations.entries(), integrations.revocationOf),
      view: verifierView
    }),
    app: appDomain(app, services.profiles.isPrivate),
    os: osDomain(defaultBrowserHost, services.profiles.isPrivate, async (ms) => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }),
    schemeApp: schemeAppDomainFor(services.profiles.isPrivate, () => integrations.entries()),
    tasks: tasksDomain({
      list: () => listTasks(tasksEnv),
      end: (pid) => endProcess(tasksEnv, pid),
      focus: (tabId, caller) => focusTab(tasksEnv, tabId, caller.contents)
    }),
    telemetry: telemetryDomain(services.profiles.isPrivate),
    updates: updatesDomain(
      async () => await services.browserUpdate.checkNow(),
      services.profiles.isPrivate,
      (answer) => { services.internalPages.publish('updates.changed', answer, ['settings']) },
      (caller, url) => { services.windows.findOwner(caller.contents)?.tabs.createTab(url) },
      isStoreInstall(),
      () => services.browserUpdate.offer(),
      (caller) => { services.windows.findOwner(caller.contents)?.tabs.openInternal('report', problemReportPath(services.browserUpdate.failedLook())) }
    ),
    report: reportDomainFor(services, ctx),
    models: modelsDomainFor(services, ctx),
    about: aboutDomain()
  }))
  registerInternalIpc(services.internalPages, internalSession, later.domains)
  for (const source of [extensions.prefs, extensions.commandKeys]) source.onChange(() => { services.internalPages.publish('extensions.changed', undefined, ['settings']) })
  // What the page lists or says of a row follows each of these, the domains found for a proxy included.
  for (const source of [integrations, integrations.grants, services.hidIntegrationDevices, health, foundDomains()]) source?.onChange(integrationsChanged)
  watchWallet(services, ctx)
  // The Scores list shows the switch of `web3.scoreMix` and each provider's block list switch, whoever changed them, and what the browser holds of each list; the AI agent list shows `ai.agent`, the Unpacked view shows `developer.unpackedIntegrations`, and the Tunnel list's path reads the browser's tunnel setting.
  services.settings.onChange((change) => { if (change.key === 'web3.scoreMix' || change.key === 'ai.agent' || change.key === 'developer.unpackedIntegrations' || change.key === 'network.tunnel.everywhere' || change.key === 'network.route.kind' || change.key === FILTER_OFF_SETTING) integrationsChanged() })
  services.scoreFilters.onChange(integrationsChanged)
  onVerifierChange(() => { services.internalPages.publish('web3.changed', verifierView(), ['settings']) })
  watchLoadOrder(integrations, () => { services.internalPages.publish('web3.loadOrder', loadOrderFacts(integrations.entries(), integrations.revocationOf), ['settings']) })
  // Reaches 'import' too, whose history box follows 'history.remember'.
  services.settings.onChange((change) => { services.internalPages.publish('settings.changed', change, ['settings', 'import']) })
  // An app's route switch is on its card in Apps: it follows the switch itself, and whether there is a proxy to turn it on for.
  routes.hub.onChange(() => { services.internalPages.publish('apps.changed', undefined, ['settings']); services.internalPages.publish('route.changed', undefined, ['settings']) })
  for (const listen of [(listener: () => void) => routes.onActiveTunnelChange(listener), (listener: () => void) => health?.onChange(listener)]) listen(() => { services.internalPages.publish('route.changed', undefined, ['settings']) })
  services.settings.onChange((change) => { if (change.key === 'network.route.proxy' || change.key === 'network.route.kind') services.internalPages.publish('apps.changed', undefined, ['settings']) })
  routes.nym.onChange(() => {
    services.internalPages.publish('nym.changed', { nym: routes.nym.state() }, ['settings'])
    services.internalPages.publish('apps.changed', undefined, ['settings'])
  })
  services.searchEngines.onChange(() => { services.internalPages.publish('searchEngines.changed', undefined, ['settings']) })
  // A release found by the background look reaches an open Settings too, not only the one its own Check now found.
  services.browserUpdate.onChange((offer) => { services.internalPages.publish('updates.changed', answerOfOffer(offer), ['settings']) })
  services.shortcuts.onChange(() => { services.internalPages.publish('shortcuts.changed', services.shortcuts.rows(), ['settings']) })
  // Every grant/revoke, from every surface (install, the site-info popover, a
  // dev-grant test seam, the Apps list's own revoke), lands through the
  // broker's four mutators -- see grant-events.ts's own header for why
  // hooking those is the whole mechanism. Undefined only before the broker
  // subsystem runs, which is always before this function is ever called.
  // Origin-keyed, not session-keyed: fires the same way for a cache-served
  // app's own partition and a granted-without-install app sharing
  // session.defaultSession (see `appSessions` above for that split).
  ctx.broker?.onGrantsChanged(() => { services.internalPages.publish('apps.changed', undefined, ['settings']) }, 'internal-pages')
  // The History page cares about every change, titles included; Settings'
  // Privacy section shows only a count, which a title update never changes
  // (history-service.ts's own `HistoryChange`) -- a retitling page (a tab's
  // own document.title, which a site may set as often as it likes) must
  // never itself keep redrawing a section that has nothing new to show.
  services.history.onChange((change) => {
    services.internalPages.publish('history.changed', undefined, ['history'])
    if (change !== 'titled') services.internalPages.publish('privacy.changed', undefined, ['settings'])
  })
  services.bookmarks.onChange(() => { services.internalPages.publish('bookmarks.changed', undefined, ['bookmarks']) })
  services.closedTabs.onChange(() => { services.internalPages.publish('history.closed', undefined, ['history']) })
  services.downloads.onChange(throttleChanges((change) => { services.internalPages.publish('downloads.changed', change, ['downloads']) }))
  services.zoomStore.onChange(() => { services.internalPages.publish('privacy.changed', undefined, ['settings']) })
  siteSettings.onChange(() => { services.internalPages.publish('sites.changed', undefined, ['settings']) })
  // An approval or a forgotten device changes an app's card and a site's row alike.
  services.hidDevices.onChange(() => {
    services.internalPages.publish('apps.changed', undefined, ['settings'])
    services.internalPages.publish('sites.changed', undefined, ['settings'])
  })
  if (ctx.broker !== undefined) forgetDevicesWhenGrantEnds(ctx.broker, services.hidDevices)
  if (ctx.broker !== undefined && ctx.integrations !== undefined) forgetIntegrationDevicesWhenGrantEnds(ctx.integrations, services.hidIntegrationDevices, ctx.broker)
  if (ctx.broker !== undefined) forgetChoicesWhenGrantEnds(ctx.broker, services.schemeChoices)
  if (ctx.broker !== undefined) forgetRoutesOfGoneApps(ctx.broker, routes)
  // The app a kind of link opens in is part of its card in Apps.
  services.schemeChoices.onChange(() => { services.internalPages.publish('apps.changed', undefined, ['settings']) })
  services.passwords.onChange(() => { services.internalPages.publish('passwords.changed', undefined, ['settings']) })
  services.profiles.onChange(() => { services.internalPages.publish('profiles.changed', undefined, ['settings', 'profiles']) })
  // Never fires in a private session: telemetry never runs there, and
  // telemetry-domain.ts's own isPrivate guard makes every change unreachable.
  if (!services.profiles.isPrivate) {
    onTelemetryChanged(() => { services.internalPages.publish('usage.changed', undefined, ['settings']) })
  }
  return {
    buildDomains: later.build,
    // A one-time cleanup that no window needs: `index.ts` runs it after the start (orphaned-app-partitions.ts's header has the reasoning).
    // A second, throwaway LoaderStorage (a stateless closure over userDataPath, as loader/subsystem.ts's) tells "a pin exists on disk" from "serving is live".
    cleanOrphanedAppPartitions: async () => {
      try {
        const apps = await permissions.list()
        const pinnedOrigins = new Set(await nodeLoaderStorage(app.getPath('userData')).listPinnedOrigins())
        await cleanOrphanedAppPartitions(app.getPath('userData'), apps, isOriginServedFromCacheSync, pinnedOrigins)
      } catch (error) { console.error('[orivon] clearing an orphaned app partition failed:', error) }
    }
  }
}
