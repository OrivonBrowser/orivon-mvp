// Brings the shell's own pages to life once the shared services exist: the
// channel they speak on, and the changes they hear about while open.
import { tunnelViews } from '../permissions/tunnel-views.js'
import { viewSources } from '../permissions/site-info-tunnel.js'
import { app, session, shell, webContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { copyAddressesLogged, copyAddressLogged } from '../os/address-clipboard-runner.js'
import { shownPagePartitions } from '../embed/embed-partitions.js'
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
import { loadOrderFacts } from '../integrations/builtins/loading.js'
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
import { ownNamesDomain } from '../own-names/own-names-domain.js'
import { settingsDomain } from '../settings/settings-domain.js'
import { startupDomain } from '../startup/startup-domain.js'
import { afterStartTail } from './after-start-tail.js'
import { shortcutsDomain } from '../shortcuts/shortcuts-domain.js'
import { pagesDomain } from './pages-domain.js'
import { appsDomain } from '../permissions/apps-domain.js'
import { budgetSettings } from '../standards/budget-rows.js'
import { siteThroughSettings } from '../standards/site-through-settings.js'
import { thirdPartyTunnelView } from '../permissions/site-info.js'
import { web3siteDataDomainFor } from '../web3site-data/web3site-data-runner.js'
import { createAppSwitches } from '../permissions/app-switches.js'
import { announceEntryChange } from '../app-setup/entry-changes.js'
import { scoreLevelOverrideFor } from '../dev/score-levels.js'
import { givenSitesOf } from '../consent/given-sites-wiring.js'
import { softeningFromContext } from '../consent/score-softening.js'
import type { AppRoutes } from '../permissions/apps-domain.js'
import { probeSocks5 } from '../../broker/route/socks5-probe.js'
import { routeDomain, tunnelFactsFor } from '../route/route-domain.js'
import { defaultTunnelRow } from '../integrations/builtins/tunnels.js'
import { foundDomains } from '../route/tunnel-domains-subsystem.js'
import { identityKeyStorage } from '../keyring/electron-keychain.js'
import { forgetKeptProvenance } from '../verifier/kept-provenance.js'
import { forgetNameSchemes, forgetNodeData, loadChoices, siteDataForgotten, verifierView } from '../verifier/verifier-subsystem.js'
import { web3Domain } from '../verifier/web3-domain.js'
import { registerAgentPackage } from '../../packages/agent/main/index.js'
import { registerSwarmPackage } from '../../packages/swarm/main/index.js'
import { knownSiteOwners } from './known-site-owners.js'
import { appDomain } from './app-domain.js'
import { telemetryDomain } from './telemetry-domain.js'
import { problemReportPath } from '../diagnostics/problem-hook.js'
import { reportDomainFor } from '../diagnostics/report-runner.js'
import { hostedChannelsOf } from '../standards/hosted-providers.js'
import { diagnostics } from '../diagnostics/diagnostics-runner.js'
import { defaultBrowserHost } from '../os/default-browser-runner.js'
import { osDomain } from '../os/os-domain.js'
import { schemeAppDomainFor } from '../os/scheme-app-runner.js'
import { updatesDomain } from '../self-update/updates-domain.js'
import { isStoreInstall } from '../os/windows-store.js'
import { profilesDomain } from '../launch/profiles-domain.js'
import { historyDomain } from '../history/history-domain.js'
import { bookmarksDomain } from '../browsing/bookmarks-domain.js'
import { clearFaviconCache } from '../browsing/favicon-fetch.js'
import { commandById } from '../shortcuts/commands.js'
import { exportBookmarksToFile } from '../browsing/bookmarks-export-runner.js'
import { openAll, openBookmark } from '../shell/bookmarks-bar/open-bookmark.js'
import { importDomain } from '../import/import-domain.js'
import { importHost } from '../import/import-host.js'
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
import { walletDomainFor } from '../wallet/wallet-domain-runner.js'
import { graphicsDomain } from '../graphics/graphics-domain.js'
import { waylandHybridOffer } from '../graphics/wayland-hybrid-runner.js'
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
import { forgetMirroredSites } from '../route/cookie-mirror/mirror-forget.js'
import { forgetNameLookups } from '../route/name-relay/lookup-forget.js'
import { forgetAllSiteModelIds } from '../standards/site-models/site-key.js'
import { profilePartitionsToClear } from '../route/site-partition.js'
import { madeSiteSessions } from '../route/site-routes.js'
import { declaresCapability } from '../site-settings/app-origin.js'
import { isWebOrigin } from '../site-settings/site-settings-controller.js'
import { resetAllSiteSettings, sitesDomain } from '../site-settings/sites-domain.js'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import { knownIcon } from '../history/favicon-host.js'
import { relayableOrigins } from '../verifier/shell-serves.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { createPermissionsController, displayableName } from '../permissions/permissions.js'
import type { SubsystemContext } from '../registry.js'
import { webFetchSlot } from '../registry-web-fetch.js'
import { hasRunner, openRunnerSheet } from '../integration-host/runner-sheet.js'
import { packageGuiDomainFor } from '../integration-host/package-gui-runner.js'
import { createConfirmPanelSource } from '../integration-host/confirm-panel.js'
import { openAccountSetup, setupAccounts } from '../integration-host/account-setup.js'
import { setConfirmPanelSource } from '../shell/confirm-sheet/panel-seam.js'
import type { RunnerSheetDeps } from '../integration-host/runner-sheet.js'
import { domainsBuiltLater, registerInternalIpc } from './internal-ipc.js'
import { announcePageChanges } from './page-changes.js'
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
  const appSwitches = createAppSwitches(ctx, softeningFor, announceEntryChange)
  // Read when asked, not now: the record is installed by the install subsystem.
  const declinedAppRows = { list: () => declinedApps()?.list() ?? [], remove: (origin: string) => declinedApps()?.remove(origin) === true, clear: () => declinedApps()?.clear() ?? true }
  // An app's devices are listed under Settings, Web3sites; a website's are under Sites; the origin decides which (ADR-0068).
  // An app not opened this session is still an app: its record on disk says so.
  const deviceRows = createDeviceRows(services.hidDevices, (origin) =>
    isWebOrigin(origin) && !declaresCapability(ctx, origin, 'devices.hid') && ctx.broker?.app.persistedAppsSync().find((app) => app.origin === origin)?.grants['devices.hid'] === undefined)
  if (ctx.extensions === undefined) {
    throw new Error('startInternalPages requires ctx.extensions -- check extensionsSubsystem\'s position in subsystems.ts')
  }
  const extensions = ctx.extensions
  if (ctx.integrations === undefined) throw new Error('startInternalPages requires ctx.integrations -- check integrationsSubsystem\'s position in subsystems.ts')
  const integrations = ctx.integrations
  const replaceUses = replaceUsesFor(ctx, integrations)
  const health = ctx.integrationHealth
  registerAgentPackage({ isPrivate: services.profiles.isPrivate, folder: app.getPath('userData') })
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
  diagnostics()?.followHistory(() => services.history.remembering)
  const appRoutes: AppRoutes = {
    stateOf: (origin) => routes.hub.state(origin),
    kindOf: (origin) => routes.hub.kindOf(origin) ?? null,
    tunnels: (via) => {
      const sources = viewSources(ctx)
      return sources === undefined ? [] : tunnelViews(sources, [via])
    },
    unreadable: () => routes.hub.unreadable(),
    blockedFor: (origin, kind) => {
      const blocked = routeSwitch.blockedFor(origin, kind)
      if (blocked === 'local') return 'not-cached'
      return blocked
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
    'own-names': ownNamesDomain(services.ownNames, { isPrivate: services.isPrivate }),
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
    graphics: graphicsDomain(x11VulkanOffer, waylandHybridOffer),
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
      browserTunnel: () => {
        const kind = routes.defaultKind()
        const row = defaultTunnelRow(integrations.entries(), kind)?.id
        return { everywhere: routes.everywhere(), kind, ...(row === undefined ? {} : { row }) }
      },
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
      siteSettings: { resetAll: () => { resetAllSiteSettings(siteSettings, deviceRows, declinedAppRows) } },
      forgetDeclinedApps: () => { if (!declinedAppRows.clear()) throw new Error('the closed first-visit questions could not be forgotten') },
      websites: session.defaultSession,
      localFiles: () => allLocalPartitions().map((partition) => session.fromPartition(partition)),
      // A website with a tunnel setting keeps its storage in a profile, which the shared session's clearing never reaches; a profile session nothing has made is not created to be cleared.
      siteSessions: () => profilePartitionsToClear((profile) => routes.store.apart(profile).length > 0, madeSiteSessions()).map((partition) => session.fromPartition(partition)),
      shownSessions: (appOrigins) => shownPagePartitions(app.getPath('userData'), appOrigins).map((partition) => session.fromPartition(partition)),
      // A tab still showing a site can write storage again, so its record stays.
      forgetSiteRecords: (spared) => {
        const shown = new Set(webContents.getAllWebContents().map((contents) => originFromUrl(contents.getURL())))
        routeSwitch.forgetClearedStorage((origin) => spared.has(origin) || shown.has(origin))
      },
      // The allowed apps that run where websites run: their data is in the sessions above, under their origin, apart from the websites'.
      appOrigins: relayableOrigins,
      forgetAppAnswers: async () => {
        for (const origin of [...relayableOrigins(), ...(await permissions.list()).map((app) => app.origin)]) siteSettings.resetSite(origin)
      },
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
        givenSitesOf(ctx).reset()
      },
      // Sites only; throws when the address choices could not be kept, which the page then names.
      forgetWalletConnections: () => { walletServices()?.connections.forgetAllSites() },
      walletConnectionsBlocked: () => walletServices()?.connections.unread()?.kind === 'file',
      forgetAccountSpecificGrants: () => { walletServices()?.accountSpecific.forgetAll((principal) => keptByNamedRecord(integrations, principal as Principal)) },
      forgetOnTheFly: async () => { await ctx.onTheFly?.forgetAll() },
      forgetKeptVersions: () => { ctx.integrationInstall?.updates?.forgetAllKept() },
      endOnTheFlyHosts: async () => { await ctx.onTheFly?.endAll() },
      forgetNameLookups,
      forgetModelIds: forgetAllSiteModelIds,
      forgetIcons: clearFaviconCache,
      forgetNodeData,
      forgetEarnedLevels: () => { forgetKeptProvenance(); services.scoreProvider.forget() },
      forgetMirroredSites,
      forgetCrashPages: (since) => { diagnostics()?.forgetPages(since) },
      now: Date.now
    }, secureDnsAnswering)),
    sites: afterStartTail(sitesDomain(siteSettings, { isPrivate: services.isPrivate, devices: deviceRows, declinedApps: declinedAppRows })),
    siteData: siteDataDomain(() => session.defaultSession, undefined, (origins) => { for (const origin of origins) { webFetchSlot.get(ctx)?.forgetSite(origin) } }),
    localFileData: localFilesDomain({
      list: () => localFileApps()?.list() ?? [],
      deleteFile: async (key) => await deleteLocalFileData({ broker: ctx.broker, userDataPath: app.getPath('userData'), clearPartition: async (partition) => { await session.fromPartition(partition).clearData() } }, key),
      clearShared: async () => { await session.fromPartition(LOCAL_FILES_PARTITION).clearData() }
    }),
    apps: afterStartTail(appsDomain({ permissions, answers: siteSettings, switches: appSwitches, devices: deviceRows, links: services.schemeChoices, userDataPath: app.getPath('userData'), identity: identityKeyStorage, routes: appRoutes, keptOffline: async (origin) => { const pin = await ctx.loader?.pinFor(origin); return pin === null || pin === undefined ? null : { version: pin.version, pinnedAt: pin.pinnedAt } }, iconFor: (address) => services.history.remembering ? knownIcon(services.history, address) : null, keptName: async (origin) => displayableName((await ctx.loader?.manifestFor(origin))?.name) ?? null, pinnedOrigins: async () => await nodeLoaderStorage(app.getPath('userData')).listPinnedOrigins(), budgets: budgetSettings(() => ctx.broker, (code) => ctx.standards?.view.describe(code)?.title), throughBudgets: siteThroughSettings(ctx), changed: announceEntryChange })),
    web3siteData: afterStartTail(web3siteDataDomainFor(services, ctx, appSwitches)),
    route: afterStartTail(routeDomain({ ...tunnelFactsFor(ctx, services.settings), probe: probeSocks5, routeSwitch: routes.routeSwitch, endpoint: ctx.integrationHost === undefined ? undefined : async (principal) => await ctx.integrationHost!.tunnels.endpoint(principal as Principal), settingsUnreadable: () => services.settings.fileUnreadable(), heldToTunnel: () => ctx.privateTunnel !== null })),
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
      (caller) => { services.windows.findOwner(caller.contents)?.tabs.openInternal('report', problemReportPath(services.browserUpdate.failedLook())) },
      services.browserUpdate.auto
    ),
    report: reportDomainFor(services, ctx),
    about: aboutDomain()
  }))
  registerInternalIpc(services.internalPages, internalSession, later.domains)
  announcePageChanges(services, ctx, { extensions, integrations, health, routes, siteSettings, integrationsChanged })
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
