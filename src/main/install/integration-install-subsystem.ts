// Publishes ctx.integrationInstall: the install of the integrations a site offers, closed over this process's one loader,
// broker, standards and registry of integrations, with the site's files held in a store of their own. Puts back, at each
// start and beside the first window, what the installed integrations had (`put-back-installed.ts`). Kept apart from the runner, which stays free of Electron, as
// app-install-subsystem.ts is from app-install.ts.
//
// Must be listed after loaderSubsystem, brokerIpcSubsystem, standardsSubsystem and integrationsSubsystem (and librariesSubsystem, which sits above the loader).
import type { Principal } from '../../broker/policy/principal.js'
import { installIntegrationHostSeam, testBuildInvokeFor } from '../dev/dev-integration-install.js'
import { netFetchJson } from '../browsing/score-provider-client.js'
import { markStartup, whenMarked } from '../startup/startup-marks-runner.js'
import { askCaller } from '../consent/ask-caller.js'
import { defaultProfileOn } from '../default-profile/default-profile.js'
import { addedLibraries } from '../integration-host/installed-host-spec.js'
import { createNodeHosting } from '../integration-host/node-hosting.js'
import { bundlesNamedBy, createIntegrationBundles } from '../integrations/integration-bundles.js'
import { createAgentReplace } from '../integrations/agent-replace.js'
import { createProtocolReplace } from '../integrations/protocol-replace.js'
import { agentsOn, setAgentsOn } from '../integrations/agent-switch.js'
import { isTurnedOff } from '../integrations/turned-off.js'
import { createIntegrationInstall } from '../integrations/integration-install.js'
import { forgetPrincipalFiles } from '../integrations/principal-files.js'
import { accountServedOf, forgetWalletOf, walletOwing } from '../integrations/principal-wallet.js'
import { createPackageNames } from '../integrations/package-names.js'
import { failureDetail, noteProblem } from '../diagnostics/problem-hook.js'
import { holdWebContent } from '../startup/web-ready.js'
import { installedOrigins, putBackHeldForTest, putBackInstalled } from './put-back-installed.js'
import { createTurns } from '../integrations/turns.js'
import { withFirstPassWrites } from '../preinstalled/first-pass-writes.js'
import { completeCarried } from '../preinstalled/carried-block.js'
import { addsOf, builtInCarriesOf, carriedPacketsOf, isOfferedOnly, listedSites, pairedNamesOf, readListed, rowCarriesOf, shelfPackagesOf } from '../preinstalled/listed.js'
import { listedIconOf } from '../preinstalled/listed-icon.js'
import { createPreinstallRecord } from '../preinstalled/record.js'
import { keepRemovals } from '../preinstalled/removals-kept.js'
import { createServed, withServed } from '../preinstalled/served.js'
import { createHolds } from '../preinstalled/holds.js'
import { anyMayBeTried } from '../preinstalled/record.js'
import { PACKETS_WINDOW_WAIT_MS, RETRY_WAITS_MS, createQuitNotice, packetsHeldForTest, settledWithin } from '../preinstalled/launch.js'
import { preinstallPassEnded } from '../preinstalled/carry-inputs.js'
import { switchOffNamed } from '../preinstalled/rows-off.js'
import type { PreinstallResult } from '../preinstalled/run.js'
import { noteClosed, resolverPacketsOf } from '../preinstalled/pending.js'
import { pendingNow, registryOf } from '../preinstalled/pending-seed.js'
import { createTryAgain } from '../preinstalled/try-again.js'
import type { ResolverRows } from '../integrations/pending-rows.js'
import { retryPreinstalls, startPreinstalls } from '../preinstalled/start.js'
import type { StartPreinstallsDeps } from '../preinstalled/start.js'
import { schemeConformance } from '../integrations/scheme-conformance.js'
import { createPublisherReader } from '../integrations/publisher-reader.js'
import { publisherNamesOver } from '../integrations/publisher-names.js'
import { createReleasesOwed } from '../integrations/releases-owed.js'
import { systemLinkAppsOf } from '../os/system-link-apps.js'
import { createUpdateKept } from '../integrations/update-kept.js'
import type { UpdateExtras } from '../integrations/integration-updates.js'
import { publishUnpacked } from '../unpacked/registry-unpacked.js'
import { createUnpackedInstall } from '../unpacked/unpacked-install.js'
import { createWidgetAdder } from '../newtab/widget-entries.js'
import { publishIntegrationInstall, publishPreinstalledAdds } from '../registry.js'
import type { Subsystem } from '../registry.js'
import { hostedForgetsOf, hostedProvidersOf, servedByRoutes } from '../standards/hosted-providers.js'
import { hostedWiringOf } from '../standards/hosted-wiring.js'
import { PENDING_RESOLVERS } from '../verifier/pending-resolvers.js'
import { hostIdOf } from '../integration-host/host-pool.js'
import { tellSiteDeleted } from '../web3site-data/site-deleted-hook.js'
import { tabKindShowing } from '../route/tab-tunnel.js'
import { knownTunnels } from '../route/tunnel-keys.js'
import { wayOfReadsIn } from '../sessions/page-way.js'
import { forgetCodeFiles, hostedSiteIds, idleHost, verifierCodePartition, verifierSiteId, verifierStore } from '../verifier/verifier-subsystem.js'
import { createDecoderHost } from '../standards/decoder-host/decoder-host-launch.js'
import { createDecoderRunner } from '../standards/decoder-runner.js'
import type { DecoderRunner } from '../standards/decoder-runner.js'
import { electronFetch } from '../../loader/electron/fetch.js'
import { electronResolveSite } from '../../loader/electron/resolve.js'
import { verifierDnslinkValues } from '../verifier/verifier-subsystem.js'
import { firstLookDelayMs, updateWatchMs } from '../verifier/test-seam.js'
import { dialogCallerFor } from './dialog-caller.js'
import { siteExtensionsOf } from './site-extensions.js'
import { updateHostsOf } from './update-hosts.js'
import { installIntegrationInstallTestHook } from './integration-install-test-hook.js'
import { INTEGRATION_CHECK_MS, startUpdateWatch } from './update-watch.js'
import { integrationWatchPaused } from './watch-paused.js'
import { seatedCryptoReplace } from '../wallet/crypto-replace-seat.js'
import { onTheFlySinks } from '../integrations/on-the-fly-sinks.js'

// What the rest of the browser takes from `../preinstalled/`, which only this file imports: how long web pages wait for the packets, the origins the build lists and the names of the preference files its packets list, which only read,
// and the one helper that copies those files into a private session, which writes inside that session's own directory. None of them adds a site or starts anything on import.
export { paymentCarriesOf, preinstalledOrigins } from '../preinstalled/listed.js'
/** The origins of the packages this run lists and adds (a test build's stand-ins included), which the registry hands a key back to. */
export const listedPacketOrigins = (): readonly string[] => addsOf(listedSites().packets).map(({ origin }) => origin)
export { carryPreferencesOrExit, preferenceFilesOf } from '../preinstalled/preference-files.js'

/** A first look soon after the start, for what changed while the browser was closed. */
const FIRST_LOOK_MS = 60_000

const CONNECTION_WAIT_MS = 3_000

/** Whose address could not be compared when the wallet that knows the connected sites is not running. */
const EVERY_SITE = 'each connected site'

/** The longest web pages wait for the installed integrations to be put back; a host's start waits for it without a bound. Provisional. */
export const PUT_BACK_WEB_WAIT_MS = 20_000

const PUT_BACK_WHAT = 'the installed integrations to be put back'

/** Told at the quit, so a pre-install try the quit ends is put back as it stood and is not one of the starts the browser cut short (`../preinstalled/launch.ts`). */
const preinstallQuit = createQuitNotice()

export const integrationInstallSubsystem: Subsystem = {
  name: 'integration-install',
  afterReady: async (ctx) => {
    const { integrations, loader, standards, broker } = ctx
    if (integrations === undefined || loader === undefined || standards === undefined || broker === undefined) {
      console.error('[integrations] adding integrations is not available: the loader, the broker, the standards or the registry did not start')
      return
    }
    // The lines that name a site or an integration go through the cut a private session writes its lines with: the principal is its kind and a hash, and an address is cut to its kind of site.
    const { warn: say, failed: sayFailed } = onTheFlySinks(ctx.privateSession)
    const bundles = createIntegrationBundles({ userData: ctx.app.getPath('userData'), fetch: electronFetch, resolve: electronResolveSite, now: () => Date.now(), named: () => bundlesNamedBy(integrations.grants) })
    // The host that runs a decoder is forked on the first decode, so a start that adds no standard never forks it.
    let runner: DecoderRunner | undefined
    const decoders: Pick<DecoderRunner, 'checkVectors'> = {
      checkVectors: async (decoder, wasm) => await (runner ??= createDecoderRunner({ host: createDecoderHost() })).checkVectors(decoder, wasm)
    }
    /** Whether the site at `origin` has a tunnel of its own. */
    const hasTunnel = (origin: string): boolean => servedByRoutes(ctx).siteTunnel(origin) !== undefined
    const publisher = createPublisherReader({ names: publisherNamesOver({ router: standards.router, providers: standards.providers }, hasTunnel), dnslinkValues: verifierDnslinkValues })
    const agentReplace = createAgentReplace({ service: integrations, turnedOff: (entry) => isTurnedOff(integrations, entry) })
    // A scheme whose links the system hands to a program is not claimed by a protocol integration until the person says so.
    const systemApp = systemLinkAppsOf(ctx.app)
    const protocolReplace = createProtocolReplace({ service: integrations, turnedOff: (entry) => isTurnedOff(integrations, entry), systemApp })
    // The packages and sites this build carries, to add at the profile's first start; the packages' names are the ones only their own origins hold.
    const listed = listedSites()
    const adds = addsOf(listed.packets)
    // Before any pass or page reads the record of the sites tried: one that is no longer JSON must not read as nothing ever tried.
    keepRemovals({ userData: ctx.app.getPath('userData'), privateSession: ctx.privateSession, sites: [...listed.packets, ...listed.sites], integrations })
    publishPreinstalledAdds(ctx, adds)
    // The origins of the packages the build carries: whichever pass of the pre-install adds one of them marks its protocol rows as the browser's own (`../preinstalled/start.ts`); a vendored site's origin is none of them.
    const packageOrigins = new Set(adds.map(({ origin }) => origin))
    // The providers of the hosted integrations are made by the first ask, which is the test of a node here, so what they are wired from is given here as the standards' start gives it.
    const hostedWiring = hostedWiringOf({ stamp: verifierCodePartition, siteId: verifierSiteId, siteIds: hostedSiteIds, profileFolder: ctx.app.getPath('userData'), privateSession: ctx.privateSession, replaceSalt: () => { verifierStore().rotatePartitionSalt(); idleHost() } })
    const installDeps = {
      loader,
      integrations,
      // Which site holds which package name: a private window reads the copy of the profile's and adds no package. A name under the browser's own prefix is held by the origin the build lists it with, and a package the build lists stays a package while it holds nothing once the profile added it, or while the person is the one who adds it.
      packageNames: createPackageNames({ userData: ctx.app.getPath('userData'), writable: !ctx.privateSession, paired: pairedNamesOf(listed.packets), listed: () => shelfPackagesOf(listed.packets, createPreinstallRecord({ userData: ctx.privateSession ? undefined : ctx.app.getPath('userData'), log: () => {} }).onShelf, !ctx.privateSession) }),
      standards: { view: standards.view, providers: standards.providers },
      // Read at the moment of the question: the shield is published once the shell exists.
      softeningFor: async (origin, badge) => ctx.scoreSofteningFor === undefined ? { level: undefined, badge: undefined } : await ctx.scoreSofteningFor(origin, badge),
      now: () => Date.now(),
      bundles,
      registry: standards.registry,
      use: broker.use,
      // Where the capability kinds an integration declares are granted, under its principal, as a site's are.
      broker,
      // By the way of the site that offers the integration, inside an install by that of the page that asked (`wayOf`).
      provider: { fetchJson: async (url, origin) => await netFetchJson(url, origin) },
      decoders,
      ...(ctx.libraries === undefined ? {} : { libraries: ctx.libraries }),
      invokeFor: testBuildInvokeFor(standards.view),
      // A protocol row for a scheme Orivon defines (web3) is held to the vectors of that scheme's file, as it is to its module's.
      extraConformance: schemeConformance,
      // A page node is tested in a host of its own, over the bundle the install just pinned; both are read when a node is started.
      nodes: createNodeHosting({ host: () => ctx.integrationHost, hub: () => hostedProvidersOf(ctx, standards, hostedWiring).hub, storage: (origin) => bundles.bundleStorageFor(origin), libraries: (origin) => addedLibraries(integrations, origin), registry: standards.view }),
      // The person is told the integration level of the content a node runs from before they add it: the Web3 Score providers are asked, and a quiet one is waited for only briefly.
      // For a site read through a tunnel they are asked through it; any other rating is asked, and kept, as the rows' are.
      connectionOf: async (identity, origin) => await standards.connectionLevels.refreshIdentity(identity, CONNECTION_WAIT_MS, hasTunnel(origin) || tabKindShowing(origin) !== undefined ? origin : undefined),
      ask: askCaller,
      systemApp,
      agentSwitch: { isOn: agentsOn, turnOn: () => { setAgentsOn(true) } },
      // Read at the moment of the offer: the wallet's codes are installed after the standards.
      replaceOffer: async (rows, caller, signal) => {
        const ask = async (spec: Parameters<typeof askCaller>[1]): ReturnType<typeof askCaller> => await askCaller(caller, spec, signal)
        await seatedCryptoReplace()?.offer(rows, ask)
        await agentReplace.offer(rows, ask)
        await protocolReplace.offer(rows, ask)
      },
      publisher,
      // The extensions a site carries are installed by the extension subsystem, which starts before this one.
      ...(ctx.extensions === undefined ? {} : { siteExtensions: siteExtensionsOf(ctx.extensions) }),
      // Before any grant, record or file of the integration is touched: the host stops, its session is cleared, and only then does the removal go on.
      endHost: async (principal: Principal) => { await ctx.integrationHost?.end(principal) },
      // For the whole removal, so a call that waited for the host's end finds nothing to start while the row is still listed.
      refuseStarts: (principal: Principal) => { ctx.integrationHost?.refuseStarts(principal) },
      allowStarts: (principal: Principal) => { ctx.integrationHost?.allowStarts(principal) },
      // After the row is unlisted and the grants are gone, so no host can start and keep again: the partitions the integration's code kept in are named anew, and the node's page lets go of the pins in them when it is told.
      forgetKept: async (principal: Principal) => { await forgetCodeFiles(principal) },
      // With the grants, before the row is unlisted: what the wallet holds under the principal (its connections, and what it may use of an Account), and nothing of the site's or of another declaration's.
      // A wallet that is not running has the forget written down for its next start, so it never keeps an integration from being removed; a private window writes nothing down, and its removals are refused.
      forgetWallet: (principal: Principal, oweIfDown: boolean) => forgetWalletOf(principal, undefined, oweIfDown && !ctx.privateSession ? walletOwing(ctx.app.getPath('userData')) : undefined),
      // Sites that used a removed Account lose their grant of the wallet code and their choice, so they can be connected again.
      accountServed: async (entryId: string) => await accountServedOf(entryId, ctx.app.getPath('userData'), ctx.broker?.use),
      // Likewise after the row is unlisted: the folder `orivon.fs` confined the integration to, so a reinstall of the same declaration finds it empty. Its grants in the broker's ledger go before the row, with the code grants (`broker` above).
      forgetFiles: async (principal: Principal) => { await forgetPrincipalFiles(ctx.app.getPath('userData'), principal) },
      // Once the row is unlisted: the id its own calls were handed ends, and the pages that kept something under it are told to let go of it.
      forgetIds: (principal: Principal) => { hostedSiteIds.endOwn(principal) },
      // Once the row is unlisted: the packages' main sides hear the principal ended, as they do of one a Delete removed, so what they kept under it goes too. A private window keeps nothing under an earlier version's principals, and refuses every removal.
      ...(ctx.privateSession ? {} : { tellEnded: (principal: Principal) => { tellSiteDeleted([principal]) } }),
      // Last, once the files and the node's pins are gone: what the browser still had to tell the integration of the spaces it retired is owed to nothing that is left, so a reinstall hears none of it.
      forgetOwed: (principal: Principal) => {
        hostedForgetsOf(standards)?.released(principal)
        hostedSiteIds.released([undefined, ...knownTunnels()].map((route) => hostIdOf(principal, route)))
      },
      // The sites whose libraries or files could not be removed with their last integration, and those an install pinned files for and did not finish: nothing else asks again.
      owed: createReleasesOwed({ userData: ctx.privateSession ? undefined : ctx.app.getPath('userData') })
    } satisfies Parameters<typeof createIntegrationInstall>[0]
    const widgets = createWidgetAdder({ loader, integrations, ask: askCaller, now: () => Date.now() })
    // Shared with the first-start pre-install, so it never overlaps an install or a removal.
    const turns = createTurns()
    const updateExtras: UpdateExtras = {
      hosts: updateHostsOf(() => ctx.integrationHost),
      relaunch: async () => { await ctx.integrationHost?.launch() },
      addressesHeld: async (row) => await (seatedCryptoReplace()?.addressesHeld(row) ?? { addresses: [], unchecked: [EVERY_SITE] }),
      publisher,
      kept: createUpdateKept({ userData: ctx.privateSession ? undefined : ctx.app.getPath('userData') }),
      paused: integrationWatchPaused,
      callerFor: (origin) => {
        const tab = ctx.openTabs?.on(origin)[0]
        return tab === undefined ? undefined : dialogCallerFor(tab, (sender) => ctx.windowForSender?.(sender as never))
      }
    }
    // What the packets the build lists declare and look like, as the build embedded it, so an ordinary start reads no packet file: the icons an installed integration may be drawn with are vetted against it,
    // and `completeCarried` and the Web3 Score migration read the packets' blocks and declarations from it. Only a packet handed in by folder (a test's) is read from its files.
    const reading = readListed(listed.packets)
    const install = createIntegrationInstall({ ...installDeps, turns, widgets, updateExtras, shipped: async () => (await reading).look, carriedPacket: carriedPacketsOf([...listed.packets, ...listed.sites]), wayOf: (caller) => wayOfReadsIn(caller?.contents?.()) })
    // A folder is loaded through the install's own parts, and a private session holds none: it adds and removes nothing.
    const unpacked = ctx.privateSession
      ? undefined
      : createUnpackedInstall({ install: installDeps, turns, userData: ctx.app.getPath('userData'), privateSession: ctx.privateSession, updates: updateExtras, remove: async (id) => await install.remove(id) })
    // What the installed integrations had is put back beside the first window, which needs none of it: a turn of its own, so every install, removal, update and pass queues behind it.
    // A host's start, web pages (for a bounded time), the Settings pages that list integrations (`putBack`) and the first pass below wait for it. What reads it sooner finds it missing: the watch over approved
    // USB devices judges nothing of a principal the broker has not registered, the providers of hosted integrations are made again as each standard is defined, and the grants watched for a revocation are read again when it ends.
    const putting = turns(async () => {
      await putBackHeldForTest()
      await putBackInstalled({ integrations, bundles, standards, broker, hosts: () => ctx.integrationHost, say })
    })
    // A host started before its grants are back would run with none, so a start waits however long it takes, and is refused when putting them back failed.
    ctx.integrationHost?.holdStarts(putting, PUT_BACK_WHAT)
    holdWebContent(PUT_BACK_WHAT, putting, PUT_BACK_WEB_WAIT_MS)
    const putBack = putting.catch((error: unknown) => {
      console.error('[integrations] the installed integrations were not put back, so no host of one starts in this run:', error)
      noteProblem({ area: 'integration', summary: 'The integrations you installed could not be restored at this start, so none of them runs until the next one.', code: 'put-back-failed', detail: failureDetail(error) ?? 'unknown failure' })
    })
    // The files no record names are removed once the window is up, in a turn of their own.
    const prune = async (): Promise<void> => {
      await putBack
      if (installedOrigins(integrations).length === 0) return
      await settledWithin(whenMarked('windowShown'), PACKETS_WINDOW_WAIT_MS)
      await turns(async () => {
        for (const origin of installedOrigins(integrations)) await bundles.prune(origin).catch((error: unknown) => { say(`[integrations] the earlier files of ${origin} were not cleared: ${String(error)}`) })
      })
    }
    prune().catch((error: unknown) => { say(`[integrations] the earlier files of the integrations were not cleared: ${String(error)}`) })
    // The packages the build carries are added through the install every added integration takes, once the first window is shown (`firstPass` below): the window waits for none of it,
    // and web pages wait for the pass (`../startup/web-ready.ts`). One that is not added is noted and tried again at the next start (and, for a refusal that comes and goes, in the background below).
    const resolverPackets = resolverPacketsOf(listed.packets, ctx.app.getPath('userData'), ctx.privateSession, registryOf(integrations))
    // The sites each pass has in hand, so the person's Try again on one waits for the pass that lists it (`../preinstalled/holds.ts`).
    const holds = createHolds()
    const preinstallOf = (sites: typeof listed.packets): StartPreinstallsDeps => ({ install: installDeps, turns, userData: ctx.app.getPath('userData'), privateSession: ctx.privateSession, withExtensions: defaultProfileOn(process.env), packageOrigins, sites, quit: preinstallQuit, retriedAtStart: resolverPackets.retriedAtStart, holds, updateExtras, moves: { hosts: updateExtras.hosts, relaunch: updateExtras.relaunch, addressesKept: async (row) => await (seatedCryptoReplace()?.addressesKept(row) ?? (async () => ({ unchecked: [EVERY_SITE] }))) } })
    // Only the two starts that add what the build carries ask for the way that starts no test host for a package it carries (`testHosts`): the pass of this start and its background rounds. Any other start, a person's Try again among them, makes every check.
    const notForCarried = (sites: typeof listed.packets): StartPreinstallsDeps => ({ ...preinstallOf(sites), testHosts: 'not-for-carried' })
    // The namespaces of the name resolvers the packages add stay closed to the router until the record says the packet was added, so no name under one is looked up in DNS meanwhile,
    // not even once the packet is given up: read now, told again whenever a pass has ended. Each packet not added, whatever its state, is named in the report with its reason.
    const toldClosed = new Set<string>()
    const markPending = async (): Promise<void> => {
      // A list that cannot be made keeps the one in force (`pendingOrKept`): an empty one would hand every listed namespace to DNS.
      const pending = await pendingNow(PENDING_RESOLVERS, async () => await resolverPackets.pending(), listed.packets, ctx.privateSession)
      PENDING_RESOLVERS.set(pending)
      noteClosed(pending, toldClosed)
    }
    // What Name resolution lists of the resolvers not added: the person's placing of the engine row, and Try again, which runs the pre-install for that one packet with
    // every check an install makes, test hosts included, after it is given a fresh run of tries (`../preinstalled/try-again.ts`).
    const resolverRows: ResolverRows = {
      packets: () => PENDING_RESOLVERS.packets(),
      place: async (namespace, first) => {
        const placed = await resolverPackets.place(namespace, first)
        if (placed) await markPending()
        return placed
      },
      tryAgain: createTryAgain({ packets: resolverPackets, sites: listed.packets, run: async (sites) => await startPreinstalls(preinstallOf(sites)), ended: markPending, holds })
    }
    await resolverPackets.reopen().catch((error: unknown) => { console.error('[preinstalled] a name resolver this browser carries that was given up was not set to be tried again:', error) })
    // A package the build carries that an earlier build added keeps the summary and the page its record then had: one that lacks either takes it from the build's own manifest of the packet, before the pass and before anything draws
    // the shelf or opens the package's page, which read the record at each ask. A packet the pass has yet to add has no record, so there is nothing to complete for it, and the record the pass writes is whole.
    const factsAsked = Date.now()
    const { blocks } = await reading
    // Only a packet handed in by folder is read from its files, so a start that waited for a read says so; an ordinary start reads none.
    const readFromFiles = listed.packets.filter((one) => one.look === undefined || one.declarations === undefined).length
    if (readFromFiles > 0) console.log(`[preinstalled] ${readFromFiles} of the ${listed.packets.length} packages listed carry no facts from the build: their files were read, and the start waited ${Date.now() - factsAsked} ms for them`)
    completeCarried(blocks, installDeps.packageNames, (line) => { console.log(line) })
    await markPending()
    // A test build can have a package's rows added off: they are switched as soon as the pass that added the packet ends.
    // The same end of a pass runs the earlier switch's carry again (a packet added after the stores were read has its rows only now), whatever the switch above did.
    const switchOff = (results: readonly PreinstallResult[]): void => {
      try {
        switchOffNamed(results, listed.packets, integrations)
      } finally {
        preinstallPassEnded()
      }
    }
    // Adds the packets: it begins when the first window is shown, so it costs that window nothing, or after a cap when none is. With nothing to add (a private session, or a record that lets no packet be tried) it begins at once.
    // It never rejects, and settles once the packets' rows are in the registry and the namespaces of the resolvers not added are listed.
    // Read after `reopen`, which gives a resolver that was given up a fresh run of tries.
    // A packet the person adds is never given to a pass, so it delays no start.
    const startPackets = listed.packets.filter((packet) => !isOfferedOnly(packet))
    const toAdd = !ctx.privateSession && anyMayBeTried(ctx.app.getPath('userData'), startPackets)
    const addPackets = async (): Promise<readonly PreinstallResult[]> => {
      if (toAdd && !await settledWithin(whenMarked('windowShown'), PACKETS_WINDOW_WAIT_MS)) console.log(`[preinstalled] no window was shown within ${String(PACKETS_WINDOW_WAIT_MS)} ms: the packages this browser carries are added without one`)
      // The pass, and what follows it, reads the registry and the standards as they are once what was installed is back.
      await putBack
      markStartup('packetsStart')
      let results: readonly PreinstallResult[] = []
      try {
        await packetsHeldForTest()
        results = await withFirstPassWrites(ctx.app.getPath('userData'), async () => await startPreinstalls(notForCarried(startPackets)), (line) => { console.log(line) })
      } catch (error) {
        console.error('[preinstalled] the packages this browser carries were not added:', error)
      }
      try {
        switchOff(results)
        await markPending()
      } catch (error) {
        console.error('[preinstalled] the name resolvers not added were not listed after the pass:', error)
      }
      markStartup('packetsAdded')
      return results
    }
    // What a package this build carries offers to add, and an Add of it, are read from the files the build holds for its site: they need no lookup of the site's name, so they hold when the package holds nothing here.
    const served = createServed({ install: installDeps, turns, userData: ctx.app.getPath('userData'), sites: listed.packets, widgets })
    const declarations = (await reading).declarations
    const firstPass = addPackets()
    publishIntegrationInstall(ctx, { ...install, ...withServed(install, served), listedDeclarations: declarations, listedIcon: listedIconOf(listed.packets), resolverRows, rowCarries: rowCarriesOf(), builtInCarries: builtInCarriesOf(), carriedPacket: carriedPacketsOf(listed.packets), firstPass, putBack })
    if (unpacked !== undefined) publishUnpacked(ctx, unpacked)
    // Only the sites a release is owed to, never a site that merely looks empty: a registry that did not load looks empty to every site.
    // Nothing is released when putting back failed: what the rows and records say is then in doubt.
    putting.then(async () => { await install.releaseLeftovers() }, () => {}).catch((error: unknown) => { console.warn(`[integrations] what deleted sites left was not released: ${String(error)}`) })
    // The sites the integrations came from are looked at whether or not a tab of theirs is open: a name can move or change hands at any time.
    const { updates } = install
    if (updates !== undefined) {
      startUpdateWatch({
        openOrigins: updates.origins,
        check: async (origin) => { await updates.check(origin) },
        intervalMs: updateWatchMs() ?? INTEGRATION_CHECK_MS,
        paused: integrationWatchPaused,
        initialDelayMs: firstLookDelayMs(FIRST_LOOK_MS),
        what: 'the integrations of a site',
        failed: sayFailed
      })
    }
    installIntegrationInstallTestHook(install)
    installIntegrationHostSeam(installDeps, ctx.integrationHost, standards, turns)
    // Adds the sites the build vendors, once each, in the background once the packages are in: the start does not wait for them. Then, after a wait, each site a pass left refused for a
    // reason that comes and goes (none of which counts as a try) is tried again, a few times; one after the other, so a single list of tries is written to at a time.
    firstPass.then(async (first) => {
      const sites = await startPreinstalls(preinstallOf(listed.sites)).catch((error: unknown) => {
        console.error('[preinstalled] the sites this browser carries were not added:', error)
        return []
      })
      switchOff(await retryPreinstalls(notForCarried([...listed.packets, ...listed.sites]), [...first, ...sites], RETRY_WAITS_MS))
      await markPending()
    }).catch((error: unknown) => { console.error('[preinstalled] the sites this browser carries were not tried again:', error) })
  },
  // Synchronous, so it lands inside the quit's short wait: the try under way is not counted as one the browser cut short.
  beforeQuit: async () => { preinstallQuit.quit() }
}
