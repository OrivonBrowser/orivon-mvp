// The Web3site data domain on the real machine: the lists of refusals, steps and skipped views are built here and
// nowhere else, so a store that holds something per site adds one step to `deleteSteps`, a view that runs a site's
// code without a tab adds one predicate to `ignoredViews`, and a reason to keep a site's files adds one refusal.
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { app, session, shell, webContents } from 'electron'
import type { WebContents } from 'electron'
import type { Manifest } from '../../contracts/manifest.js'
import { nodeFs } from '../../broker/adapters/node-fs-adapter.js'
import type { Principal } from '../../broker/policy/principal.js'
import { appDataRoot, partitionFor } from '../../broker/grants/origin-hash.js'
import { appRootDirectoryName } from '../../loader/index.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { forgetServingFor, holdsFsGrant, isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import { codeFactsOf, connectionsRefresherOf } from '../consent/code-grant-facts.js'
import { isIntegrationHost } from '../integration-host/host-view.js'
import { extensionsCarriedFrom } from '../integrations/carried-extensions.js'
import { keptByNamedRecord } from '../integrations/held-principal.js'
import { setAsideKept } from '../integrations/kept-set-aside.js'
import { keptSetAsideDeps } from '../integrations/kept-set-aside-deps.js'
import { installedFrom, librariesOf, providedBy } from '../integrations/install-entry-points.js'
import { installedPublisher } from '../../packages/swarm/main/index.js'
import { siteExtensionsOf } from '../install/site-extensions.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { firstVisitNow } from '../app-setup/tab-setup-ref.js'
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import type { SubsystemContext } from '../registry.js'
import { forgetStats } from '../verifier/forgotten-stats.js'
import { createPublishedFolders } from '../verifier/published-folders.js'
import { forgetCodeFiles, ipfsPublishingNode, lastingAddresses, loadChoices, principalsKeepingFor, siteDataForgotten, verifierIpfsPinsIn, verifierIpfsPublishIn } from '../verifier/verifier-subsystem.js'
import { madeSiteSessions } from '../route/site-routes.js'
import { modelsSlot } from '../registry-models.js'
import { pinningSlot } from '../registry-pinning.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import { PROFILES, profilePartitionsToClear } from '../route/site-partition.js'
import type { ShellServices } from '../shell/shell-services.js'
import { pickFolder, pickOpenFile, pickSaveFile } from '../shell/file-dialogs.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { AppSwitches } from '../permissions/app-switches.js'
import { addDeclinedCapability } from '../consent/request-grant.js'
import { siteSettingsControllerFor } from '../site-settings/site-settings-runner.js'
import { checkSiteStorage, exportSiteStorage, importSiteStorage, removeHostCookies } from '../site-storage/site-storage-runner.js'
import { isStorageDocument, storageDocumentOpen } from '../site-storage/storage-document.js'
import { storageSessionFor } from '../site-storage/storage-session.js'
import { addressesQuestion } from './address-steps.js'
import { accountSpecificGrantsStep, browserStorageStep, confirmedGrantsStep, deleteSiteData, extensionsStep, loadChoicesStep, modelCallsStep, onTheFlyStep, permissionsStep } from './delete-site-data.js'
import { choicesStep, deleteStepsOf } from './delete-plan.js'
import type { DeleteChoice, DeletePlan, DeleteRefusal, DeleteStep } from './delete-site-data.js'
import { createExporter } from './export-site.js'
import { replaceFilesFolder } from './files-swap.js'
import { copyImportFolder, walkImportFolder } from './import-folder.js'
import { feedKeysFor, feedOwners } from './feed-principals.js'
import { installBackedDeps, installedPrincipalsOf, namedLibraries, stepsThatSpare } from './integration-steps.js'
import type { OwedPrincipals } from './integration-steps.js'
import { readSiteArchive } from './site-archive-reader.js'
import { createImporter } from './import-site.js'
import type { PermissionRow } from './import-site.js'
import { createBusy } from './site-busy.js'
import type { IgnoredView } from './site-busy.js'
import { writeArchive, readSiteFiles } from './site-archive-runner.js'
import { declaredQuota, ensureFilesFolder, filesFolderFor, filesFolderState } from './site-files.js'
import { publishedStatus } from './published-status.js'
import type { PublishedSource } from './published-status.js'
import { web3siteDataDomain } from './web3site-data-domain.js'
import type { SiteDataStatus } from './web3site-data-domain.js'

/** Why a delete is refused while the site is in use, in words that follow "Orivon did not delete anything:". */
const BUSY_REFUSAL = { open: 'a tab of this site is open', copying: 'its storage is being copied' } as const

export function web3siteDataDomainFor (services: ShellServices, ctx: SubsystemContext, switches: AppSwitches): InternalDomain {
  const userDataPath = app.getPath('userData')
  const files = nodeFs(userDataPath)
  const siteSettings = siteSettingsControllerFor(services, ctx)
  const routes = ctx.routes
  if (routes === undefined) throw new Error('web3siteDataDomainFor requires ctx.routes -- check routeSubsystem\'s position in subsystems.ts')

  // Hidden documents Orivon opened itself are not a page the person has open: the storage copy, and the sealed host of an integration the site offers.
  const ignoredViews: Array<IgnoredView<WebContents>> = [isStorageDocument, isIntegrationHost]
  const busy = createBusy({
    views: () => webContents.getAllWebContents(),
    ignoredViews,
    // A sleeping tab has no live view, yet loads its page again when it wakes.
    sleepingTabUrls: () => services.windows.all().flatMap(({ tabs }) => tabs.ids().flatMap((id) => { const url = tabs.record(id)?.sleeping?.url; return url === undefined ? [] : [url] })),
    runningWorkers: async (origin) => (await storageSessionFor(origin)).serviceWorkers.getAllRunning(),
    storageDocumentOpen
  })

  const refusals: DeleteRefusal[] = [
    async (origin) => {
      const now = await busy(origin)
      return now === 'open' || now === 'copying' ? BUSY_REFUSAL[now] : null
    }
  ]

  // Read at call time: the registry and the install are published after the shell exists.
  const addedBy = (origin: string): ReturnType<typeof providedBy> => ctx.integrations === undefined ? [] : providedBy(ctx.integrations, origin)
  // The extensions a site's declarations installed; a private window lists none, as it lists no integration.
  const carriedBy = (origin: string): ReturnType<typeof extensionsCarriedFrom> => ctx.extensions === undefined || services.isPrivate ? [] : extensionsCarriedFrom(siteExtensionsOf(ctx.extensions).installed(), origin)

  // Asking never starts the node: a count is left out while it is not running.
  const addressesOf = async (origin: string): Promise<SiteDataStatus['lastingAddresses']> => await addressesQuestion({ isPrivate: services.isPrivate, principalsOf: (each) => lastingAddresses.principalsOf(each, installedPrincipalsOf(ctx.integrations, each)), count: lastingAddresses.count }, origin)
  // What the panel says of the folders a site published: listed from the node only while it runs, and read at the person's pinning service, if one is set.
  const publishedFolders = createPublishedFolders({ principalsOf: principalsKeepingFor, profiles: [undefined, ...PROFILES], pins: verifierIpfsPinsIn, publish: verifierIpfsPublishIn, nodeReady: ipfsPublishingNode.ready })
  const publishedSource: PublishedSource = {
    folders: async (origin) => services.isPrivate ? undefined : await publishedFolders(origin),
    service: async () => await pinningSlot.get(ctx)?.service.name(),
    states: async (cids) => await pinningSlot.get(ctx)?.service.states(cids) ?? new Map()
  }
  // The feeds the site publishes under: its own (the site, and the principals that kept files) and those of the integrations installed from it.
  const feedsOf = async (origin: string): Promise<{ readonly own: number, readonly integrations: number }> => {
    const feeds = installedPublisher()?.feeds
    if (feeds === undefined) return { own: 0, integrations: 0 }
    const owners = feedOwners(origin, principalsKeepingFor(origin), installedPrincipalsOf(ctx.integrations, origin))
    const counted = async (principals: readonly string[]): Promise<number> => (await Promise.all(principals.map(async (principal) => await feeds.count(principal)))).reduce((sum, count) => sum + count, 0)
    return { own: await counted(owners.own), integrations: await counted(owners.integrations) }
  }

  // Whether a handler was serving the origin before the first step ended it: its partition then holds data the origin's pin does not name.
  const servedBefore = new Set<string>()

  // Nothing a record this build cannot read names is forgotten with the site: its Account use stays with its grants. A record that names no site names none.
  const keptByRecord = (principal: string): boolean => ctx.integrations !== undefined && keptByNamedRecord(ctx.integrations, principal as Principal)

  // The origins whose permissions step failed in this delete: their address choices stay with the grants.
  const permissionsFailed = new Set<string>()

  // The integrations a Delete removed whose wallet connections it could not forget yet, by site: the next Delete of the site in this run still forgets them.
  const connectionsOwed: OwedPrincipals = new Map()

  // The steps of one Delete, built for what the person ticked: an integration or an extension that was not ticked stays in the browser.
  // The libraries the question named are the only ones the Delete releases: one an install adds while it waits its turn, or after the question was shown, is not the Delete's.
  const stepsFor = (choice: DeleteChoice, origin: string): DeleteStep[] => {
    // Bounded when the request arrives, to the libraries the site holds: a page cannot name one the browser did not show for it.
    const libraries = namedLibraries(ctx.integrations, origin, choice.libraries, choice.keptRecords)
    // The steps that spare what a row this build cannot read may own say so for the report, once, and only when they run: after the refusals.
    const { integration, sharedLibraries } = stepsThatSpare({
      chosen: choice.integrations,
      integrations: () => ctx.integrations,
      pastCapOnly: (site) => ctx.integrations?.holdsPastCapOrigin(site) === true,
      principalsKeepingFor,
      forgetCodeFiles,
      connections: () => walletServices()?.connections,
      owed: connectionsOwed,
      setAsideChosen: choice.keptRecords,
      setAside: async (origin) => await setAsideKept(keptSetAsideDeps(ctx), origin, { release: false }),
      choicePrincipals: () => walletServices()?.triage.state().choices.map(({ principal }) => principal) ?? [],
      permissionsFailed,
      broker: () => ctx.broker,
      lastingAddresses: { chosen: choice.addresses, blocked: lastingAddresses.blocked, principalsOf: lastingAddresses.principalsOf, forget: lastingAddresses.forget, kept: (principals) => { forgetStats.note('kept-by-choice', principals) } },
      ...installBackedDeps(() => ctx.integrationInstall, libraries)
    }, { libraries: () => ctx.libraries, named: libraries })
    return deleteStepsOf({
      integration,
      offlineDownload: { name: 'offline download', run: async (origin) => { await firstVisitNow()?.forget(origin) } },
      offlineServing: { name: 'offline serving', run: async (origin) => { if (isOriginServedFromCacheSync(origin)) servedBefore.add(origin); await forgetServingFor(origin) } },
      permissions: permissionsStep(async (origin) => { await ctx.broker?.forgetOrigin(origin) }, permissionsFailed),
      sharedLibraries,
      feedKeys: feedKeysFor({ installed: () => installedFrom(ctx.integrations?.entries() ?? [], origin), keeping: principalsKeepingFor, drop: async (principal) => await installedPublisher()?.feeds.dropCaller(principal), choice }, origin),
      choices: choicesStep({
        schemes: services.schemeChoices,
        forgetDevices: (origin) => { services.hidDevices.forgetOrigin(origin) },
        forgetRoute: (origin) => { if (routes.store.stateOf(origin) !== undefined) routes.forget(origin) },
        resetSettings: (origin) => { siteSettings.resetSite(origin) }
      }),
      loadChoices: loadChoicesStep((origin) => { loadChoices().forget(origin) }),
      confirmedGrants: confirmedGrantsStep((origin) => { try { loadChoices().forgetConfirmedGrants(origin) } finally { siteDataForgotten() } }),
      accountSpecific: accountSpecificGrantsStep((origin) => { walletServices()?.accountSpecific.forgetOrigin(origin, keptByRecord) }),
      onTheFly: onTheFlyStep(async (origin) => { await ctx.onTheFly?.forget(origin) }),
      modelCalls: modelCallsStep((origin) => { modelsSlot.get(ctx)?.forgetCallsOf(origin) }),
      extensions: extensionsStep({ carriedBy, chosen: choice.extensions, remove: async (id) => { await ctx.extensions?.uninstall(id); services.internalPages.publish('extensions.changed', undefined, ['settings']) } }),
      browserStorage: browserStorageStep({
        // Only an origin that has a partition: asking for any other would make an empty one.
        ownSession: async (origin) => servedBefore.delete(origin) || (await nodeLoaderStorage(userDataPath).listPinnedOrigins()).includes(origin) ? session.fromPartition(partitionFor(origin)) : undefined,
        // The default session and the sessions of the tunnel profiles the store names the origin in, made this run or not (they outlive a run).
        sharedSessions: (origin) => {
          const apart = PROFILES.filter((profile) => routes.store.isApart(origin, profile))
          return [session.defaultSession, ...profilePartitionsToClear((profile) => apart.includes(profile), madeSiteSessions()).map((name) => session.fromPartition(name))]
        },
        removeCookies: removeHostCookies,
        cleared: (origin) => { for (const profile of PROFILES) if (routes.store.isApart(origin, profile)) routes.store.dropApart(origin, profile) }
      }),
      files: {
        name: 'files and offline copy',
        run: async (origin) => {
          await rm(appDataRoot(userDataPath, origin), { recursive: true, force: true })
          await rm(join(userDataPath, 'apps', appRootDirectoryName(origin)), { recursive: true, force: true })
        }
      },
      list: { name: 'list', run: () => { services.internalPages.publish('apps.changed', undefined, ['settings']) } }
    })
  }
  const planFor = (choice: DeleteChoice, origin: string): DeletePlan => ({ refusals, steps: stepsFor(choice, origin) })

  const exportSite = createExporter<InternalCaller>({
    isPrivate: services.isPrivate,
    pickSave: async (defaultName, caller) => await pickSaveFile(services.windows.findOwner(caller.contents)?.window, { title: 'Export site', defaultPath: join(app.getPath('downloads'), defaultName), filters: [{ name: 'Orivon site export', extensions: ['zip'] }] }),
    busy,
    readFiles: async (origin, maxBytes, exclude) => await readSiteFiles(filesFolderFor(userDataPath, origin), maxBytes, exclude),
    exportStorage: async (origin, sink, options) => await exportSiteStorage(origin, sink, options),
    writeArchive,
    grants: async (origin) => await ctx.broker?.app.grants(origin) ?? [],
    codeGrants: (origin) => ctx.broker?.use.granted(origin) ?? [],
    declined: async (origin) => await ctx.broker?.declinedCapabilitiesFor(origin),
    linkSchemes: (origin) => services.schemeChoices.schemesOf(origin),
    pin: async (origin) => await ctx.loader?.pinFor(origin) ?? null,
    siteName: async (origin) => await ctx.broker?.app.manifest(origin).then((manifest) => manifest.name, () => undefined),
    display: formatOriginForDisplay,
    now: () => new Date(),
    orivonVersion: app.getVersion()
  })

  const manifestOf = async (origin: string): Promise<Manifest | undefined> => await ctx.broker?.app.manifest(origin).catch(() => undefined)
  const importData = createImporter<InternalCaller>({
    isPrivate: services.isPrivate,
    busy,
    keepsFiles: async (origin) => filesFolderState(userDataPath, origin) === 'exists' || (ctx.broker !== undefined && await holdsFsGrant(ctx.broker, origin)) || (await manifestOf(origin))?.capabilities.fs !== undefined,
    // The domain as the Settings page words it: a site on https is named without the scheme.
    display: (origin) => formatOriginForDisplay(origin).replace(/^https:\/\//, ''),
    pickFolder: async (title, caller) => await pickFolder(services.windows.findOwner(caller.contents)?.window, { title }),
    pickFile: async (title, caller) => await pickOpenFile(services.windows.findOwner(caller.contents)?.window, { title, filters: [{ name: 'Orivon site export', extensions: ['zip'] }] }),
    walk: async (folder) => await walkImportFolder(folder),
    copyFolder: async (source, folder, staged) => await copyImportFolder(source, folder, staged),
    readArchive: async (path, origin) => await readSiteArchive(path, origin),
    checkStorage: async (origin, source) => {
      const result = await checkSiteStorage(origin, source)
      return result.ok ? { ok: true, counts: result.inventory } : { ok: false, detail: result.detail ?? result.reason }
    },
    importStorage: async (origin, source, mayWrite) => await importSiteStorage(origin, source, { mayWrite }),
    ask: async (spec, caller) => await askQuestion({ contents: caller.contents }, spec),
    quotaBytes: async (origin) => await declaredQuota(manifestOf(origin), async () => await ctx.loader?.manifestFor(origin)),
    replaceFiles: async (origin, write, options) => await replaceFilesFolder({ files }, origin, write, options),
    permissionRows: async (origin) => {
      if (ctx.broker?.app.isRegisteredSync(origin) !== true || await manifestOf(origin) === undefined) return undefined
      return (await switches.rowsFor(origin)).map((row): PermissionRow => ({ capability: row.capability, on: row.on, canTurnOn: row.canTurnOn, warning: row.warning, message: row.message, patterns: row.patterns }))
    },
    givePermission: async (origin, row) => await switches.set(origin, row.capability, true, row.patterns) === 'ok',
    recordDeclined: async (origin, capabilities) => { for (const capability of capabilities) if (ctx.broker !== undefined) await addDeclinedCapability(ctx.broker, origin, capability) },
    // A browser holding no broker or no standards defines no code: every archived one is then listed as not described.
    codeGrantPlan: (origin, codes) => ctx.broker?.use.plan(origin, codes) ?? { origin, unasked: true, codes: codes.map((code) => ({ code, known: false, groups: [], declined: false })) },
    codeFactsOf: (code) => ctx.standards === undefined ? undefined : codeFactsOf(ctx.standards)(code),
    refreshConnections: async (codes) => { if (ctx.standards !== undefined) await connectionsRefresherOf(ctx.standards)(codes) },
    giveCodeGrant: (origin, code, groups) => {
      if (ctx.broker === undefined) return false
      try {
        // The same record the Allow on this site button makes: remembered, for exactly the groups the person left on.
        ctx.broker.use.grant(origin, ctx.broker.use.plan(origin, [code], groups), { decision: 'remembered', groups: [{ code, groups }] })
        return true
      } catch (error) {
        console.error('[web3site-data] a code grant could not be restored', error)
        return false
      }
    },
    keptOffline: async (origin) => (await ctx.loader?.pinFor(origin) ?? null) !== null,
    changed: () => { services.internalPages.publish('apps.changed', undefined, ['settings']) }
  })

  return web3siteDataDomain({
    status: async (origin) => ({
      ...await addressesOf(origin).then((addresses) => addresses === undefined ? {} : { lastingAddresses: addresses }),
      busy: await busy(origin),
      filesFolder: filesFolderState(userDataPath, origin),
      private: services.isPrivate,
      providedIntegrations: addedBy(origin).map(({ id, name, typeWords }) => ({ id, name, typeWords })),
      providedExtensions: carriedBy(origin).map(({ id, name }) => ({ id, name, typeWords: 'extension' })),
      libraries: ctx.integrations === undefined ? [] : librariesOf(ctx.integrations, origin, true),
      keptRecords: ctx.integrations === undefined || services.isPrivate ? 0 : ctx.integrations.keptHoldOf(origin).records,
      keptRows: ctx.integrations === undefined || services.isPrivate ? 0 : ctx.integrations.keptHoldOf(origin).rows,
      alsoFor: ctx.integrations === undefined || services.isPrivate ? [] : ctx.integrations.keptSites().find((site) => site.origin === origin)?.alsoFor ?? [],
      ...await feedsOf(origin).then(({ own, integrations }) => ({ swarmFeeds: own + integrations, ...(integrations > 0 && { integrationFeeds: integrations }) })),
      ...await publishedStatus(origin, publishedSource).then((published) => published === undefined ? {} : { published })
    }),
    openFolder: async (origin) => {
      if (services.isPrivate) return { ok: false, reason: 'A private window deletes its files when it closes' }
      if (filesFolderState(userDataPath, origin) === 'none' && !(ctx.broker !== undefined && await holdsFsGrant(ctx.broker, origin))) return { ok: false, reason: 'This site keeps no files' }
      // Read at call time so a spec can replace it.
      const failure = await shell.openPath(ensureFilesFolder(files, origin))
      return failure === '' ? { ok: true } : { ok: false, reason: failure }
    },
    deleteData: async (origin, choice) => await deleteSiteData(planFor(choice, origin), origin),
    exportData: exportSite,
    importData,
    openSite: (origin, caller) => {
      const owner = services.windows.findOwner(caller.contents)
      if (owner === undefined) return false
      owner.tabs.createTab(`${origin}/`)
      return true
    }
  })
}
