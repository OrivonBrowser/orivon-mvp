// The Web3site data domain on the real machine: the lists of refusals, steps and skipped views are built here and
// nowhere else, so a store that holds something per site adds one step to `deleteSteps`, a view that runs a site's
// code without a tab adds one predicate to `ignoredViews`, and a reason to keep a site's files adds one refusal.
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { app, session, shell, webContents } from 'electron'
import type { WebContents } from 'electron'
import type { Manifest } from '../../contracts/manifest.js'
import { nodeFs } from '../../broker/adapters/node-fs-adapter.js'
import { appDataRoot, partitionFor } from '../../broker/grants/origin-hash.js'
import { appRootDirectoryName } from '../../loader/index.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { forgetServingFor, holdsFsGrant, isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import { codeFactsOf, connectionsRefresherOf } from '../consent/code-grant-facts.js'
import { isIntegrationHost } from '../integration-host/host-view.js'
import { extensionsCarriedFrom } from '../integrations/carried-extensions.js'
import { libraryNamesOf, providedBy } from '../integrations/install-entry-points.js'
import { siteExtensionsOf } from '../install/site-extensions.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { firstVisitNow } from '../app-setup/tab-setup-ref.js'
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import type { SubsystemContext } from '../registry.js'
import { forgetCodeFiles, loadChoices, principalsKeepingFor, siteDataForgotten } from '../verifier/verifier-subsystem.js'
import { madeSiteSessions } from '../route/site-routes.js'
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
import { accountSpecificGrantsStep, browserStorageStep, confirmedGrantsStep, deleteSiteData, extensionsStep, loadChoicesStep, onTheFlyStep, permissionsStep } from './delete-site-data.js'
import type { DeleteChoice, DeletePlan, DeleteRefusal, DeleteStep } from './delete-site-data.js'
import { createExporter } from './export-site.js'
import { replaceFilesFolder } from './files-swap.js'
import { copyImportFolder, walkImportFolder } from './import-folder.js'
import { integrationSteps } from './integration-steps.js'
import { readSiteArchive } from './site-archive-reader.js'
import { createImporter } from './import-site.js'
import type { PermissionRow } from './import-site.js'
import { createBusy } from './site-busy.js'
import type { IgnoredView } from './site-busy.js'
import { writeArchive, readSiteFiles } from './site-archive-runner.js'
import { declaredQuota, ensureFilesFolder, filesFolderFor, filesFolderState } from './site-files.js'
import { web3siteDataDomain } from './web3site-data-domain.js'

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

  // Whether a handler was serving the origin before the first step ended it: its partition then holds data the origin's pin does not name.
  const servedBefore = new Set<string>()

  // The origins whose permissions step failed in this delete: their address choices stay with the grants.
  const permissionsFailed = new Set<string>()

  // The steps of one Delete, built for what the person ticked: an integration or an extension that was not ticked stays in the browser.
  const stepsFor = (choice: DeleteChoice): DeleteStep[] => {
    const integration = integrationSteps({
      chosen: choice.integrations,
      integrations: () => ctx.integrations,
      principalsKeepingFor,
      forgetCodeFiles,
      connections: () => walletServices()?.connections,
      permissionsFailed,
      broker: () => ctx.broker,
      remove: async (id) => ctx.integrationInstall === undefined ? { ok: false, reason: 'not available' } : await ctx.integrationInstall.remove(id),
      forgetKeptVersion: (origin) => { ctx.integrationInstall?.updates?.forgetKept(origin) }
    })
    return [
      // An allowed app's download goes on after its tab closes and would pin the site again once the rest was deleted.
      { name: 'offline download', run: async (origin) => { await firstVisitNow()?.forget(origin) } },
      { name: 'offline serving', run: async (origin) => { if (isOriginServedFromCacheSync(origin)) servedBefore.add(origin); await forgetServingFor(origin) } },
      permissionsStep(async (origin) => { await ctx.broker?.forgetOrigin(origin) }, permissionsFailed),
      { name: 'shared libraries', run: async (origin) => { await ctx.libraries?.forgetSite(origin) } },
      // After the grants: nothing of the site can ask the node for anything more. The files of an installed integration are its removal's to let go of.
      integration.keptFiles,
      {
        name: 'link, device and tunnel choices',
        run: (origin) => {
          // Only the app the site was chosen as: an installed integration that takes the links stays the active row.
          for (const scheme of services.schemeChoices.choicesOf(origin)) services.schemeChoices.forget(scheme)
          services.hidDevices.forgetOrigin(origin)
          if (routes.store.stateOf(origin) !== undefined) routes.forget(origin)
          siteSettings.resetSite(origin)
        }
      },
      loadChoicesStep((origin) => { loadChoices().forget(origin) }),
      confirmedGrantsStep((origin) => { loadChoices().forgetConfirmedGrants(origin); siteDataForgotten() }),
      // After the grants: a site that is connected again asks again, and is given an address anew. The choices of an installed integration stay with its grants.
      integration.walletConnections,
      // The grants of a site's own integrations to use an Account are the site's too, and no code grant holds them.
      accountSpecificGrantsStep((origin) => { walletServices()?.accountSpecific.forgetOrigin(origin) }),
      // Its own integrations are ended and forgotten before the storage goes: nothing the site ran for itself keeps an id there to read back.
      onTheFlyStep(async (origin) => { await ctx.onTheFly?.forget(origin) }),
      // Only what the person ticked, through the removal an install is taken back by, and before the storage: what goes never runs on over data that is gone.
      integration.integrations,
      integration.removedConnections,
      integration.removedFiles,
      // After the removal: a dashboard that stays installed and in use is given back the list its site's grants held.
      integration.keptDashboard,
      // The extensions the site carried that the person ticked, through the removal the Extensions view uses.
      extensionsStep({ carriedBy, chosen: choice.extensions, remove: async (id) => { await ctx.extensions?.uninstall(id); services.internalPages.publish('extensions.changed', undefined, ['integrations']) } }),
      browserStorageStep({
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
      {
        name: 'files and offline copy',
        run: async (origin) => {
          await rm(appDataRoot(userDataPath, origin), { recursive: true, force: true })
          await rm(join(userDataPath, 'apps', appRootDirectoryName(origin)), { recursive: true, force: true })
        }
      },
      { name: 'list', run: () => { services.internalPages.publish('apps.changed', undefined, ['settings']) } }
    ]
  }
  const planFor = (choice: DeleteChoice): DeletePlan => ({ refusals, steps: stepsFor(choice) })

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
      busy: await busy(origin),
      filesFolder: filesFolderState(userDataPath, origin),
      private: services.isPrivate,
      providedIntegrations: addedBy(origin).map(({ id, name, typeWords }) => ({ id, name, typeWords })),
      providedExtensions: carriedBy(origin).map(({ id, name }) => ({ id, name, typeWords: 'extension' })),
      libraries: ctx.integrations === undefined ? [] : libraryNamesOf(ctx.integrations, origin)
    }),
    openFolder: async (origin) => {
      if (services.isPrivate) return { ok: false, reason: 'A private window deletes its files when it closes' }
      if (filesFolderState(userDataPath, origin) === 'none' && !(ctx.broker !== undefined && await holdsFsGrant(ctx.broker, origin))) return { ok: false, reason: 'This site keeps no files' }
      // Read at call time so a spec can replace it.
      const failure = await shell.openPath(ensureFilesFolder(files, origin))
      return failure === '' ? { ok: true } : { ok: false, reason: failure }
    },
    deleteData: async (origin, choice) => await deleteSiteData(planFor(choice), origin),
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
