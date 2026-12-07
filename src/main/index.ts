import { provideHistoryToHostSeam } from './dev/dev-integration-install.js'
import { join } from 'node:path'
import { app, BaseWindow, dialog, nativeTheme, screen, session } from 'electron'
import { createShellWindow, resolveDashboardUrl } from './shell/window.js'
import { fileProtocolFuse } from './local-files/file-fuse.js'
import { answerLaunch } from './shell/opener.js'
import { openBeside } from './shell/open-beside.js'
import { openedInFront } from './shell/redirect-capture.js'
import { createShellServices } from './shell/shell-services.js'
import { createShellSoftening, strictestTabOn } from './shell/shell-softening.js'
import { runShellAfterStart, runShellInstallers } from './shell/shell-installers.js'
import { askQuestion } from './shell/question/ask-question.js'
import { SHELL_PARTITION } from './shell/shell-session.js'
import { attachExtensionShell } from './extensions/extension-host.js'
import { createExtensionEntries, restoreExtensionEntries } from './extensions/extension-entries.js'
import { installCookieMirror } from './route/cookie-mirror/install-cookie-mirror.js'
import { foundDomains } from './route/tunnel-domains-subsystem.js'
import { startFirstRunFlavour } from './flavour/start-first-run-flavour.js'
import { registerNewTabIpc } from './newtab/newtab-ipc.js'
import { newTabUpdate } from './self-update/update-pill.js'
import { applyThemeSetting } from './settings/settings-appliers.js'
import { startInternalPages } from './pages/start-internal-pages.js'
import { installShortcuts } from './shortcuts/install-shortcuts.js'
import { installSpellcheck } from './spellcheck/install-spellcheck.js'
import { installZoom } from './zoom/install-zoom.js'
import { installShellStyle } from './appearance/shell-style-runner.js'
import { internalSession } from './pages/internal-session.js'
import { installHistory } from './history/install-history.js'
import { installDownloads } from './downloads/install-downloads.js'
import { installDownloadsPeek } from './downloads/auto-open.js'
import { createSubsystemContext, criticalFailureMessage, publishOpenTabs, publishScoreSofteningFor, publishScoreVerdictFor, publishShowNotice, publishWindowForSender, runAfterReady, runAfterWindow, runBeforeQuit, runBeforeReady, type SubsystemFailure } from './registry.js'
import { subsystems } from './subsystems.js'
import { DebouncedWriter } from './storage/debounced-writer.js'
import { devOnlySwitches } from './shell/dev-switches.js'
import { applyGlobalPrivacyControl } from './privacy/gpc-switch.js'
import { disableDnsPrefetching } from './privacy/dns-prefetch-switch.js'
import { readSettingBeforeReady } from './settings/settings-file.js'
import { chromeUserAgent } from './shell/user-agent.js'
import { planIntro } from './shell/intro-state.js'
import { whatsNewDue } from './info/whats-new-runner.js'
import { setTelemetryOn, telemetryRenewal, welcomeOffersTelemetry } from '../telemetry/runner.js'
import { firstWindowOptions } from './shell/first-window.js'
import { seedClosedStack } from './session-restore/restore.js'
import { flavourOfCommandLine, offerFirstRunFlavour } from './launch/first-run-flavour.js'
import { atStartup, readLaunchRequest, type LaunchRequest } from './launch/launch-request.js'
import { handleOpenUrl } from './os/open-url.js'
import { handleOpenFile } from './os/open-file.js'
import { removeAfterExit, removePrivateDir, sweepPrivateDirs } from './launch/private-session.js'
import { copyPrivateExtensions } from './launch/private-extensions.js'
import { carryPreferencesOrExit, preinstalledOrigins } from './install/integration-install-subsystem.js'
import { copyPrivatePicture } from './launch/private-picture.js'
import { moveLongNamedPartitionFolders } from './launch/partition-folders.js'
import { loadFetchStack } from './startup/fetch-stack.js'
import { startFailureText } from './startup/start-failure.js'
import { openWebContent, webContentReady } from './startup/web-ready.js'
import { afterStart } from './startup/after-start.js'
import { verifyDeferredTrees } from '../loader/electron/serve.js'
import { endStart, startTail } from './startup/window-first.js'
import { KIOSK_FLAG } from './window-state/kiosk.js'
import { installFocusedContentsGuard } from './focus/focused-contents-guard.js'
import { documentLoads, uncheckedHttpsIn } from './verifier/document-loads-store.js'
import { nodeSettings, watchNodeSettings } from './announce/node-settings-hook.js'
import { configureVerifier, verifierCodePartition, ethereumNodesChanged, ethServersChanged, gnosisServersChanged, installedNodesChanged, ipfsSettingsChanged, lightClientSettingChanged, lightClientSwitchedOff, loadOrderChanged, followNameResolvers, settleInstalledSources, tunnelDefaultChanged, verifierEthContentCid, verifierEthRpc, verifierIpfsFolder, verifierIpfsGet, verifierIpfsPins, verifierIpfsPublish, verifierIpfsPublishing, verifierHostAwake, configureIpfsPublishPort, ipfsKeepAnnounced, ipfsNodeKeyStorage, ipfsOpenPort, ipfsPublishPort, ipfsPublishRelaySet, ipfsPublishingNode, codeRetirementsOf, keptByOthersOf, lastingAddresses, idleHost, verifierStore, verifierNameForget, verifierNameRecords, verifierRecordFetch } from './verifier/verifier-subsystem.js'
import { protocolProviderOf, protocolRowOf, rowSourcesOf } from './verifier/scheme-claims.js'
import { installRowEndpoints } from './verifier/row-endpoint-install.js'
import { portHolderOf } from './verifier/page-node.js'
import { nodesRunThroughTunnel } from './verifier/node-route.js'
import { chainServers } from './verifier/chain-servers.js'
import { failureDetail, noteProblem } from './diagnostics/problem-hook.js'
import { noteSecret } from './diagnostics/secret-scrub.js'
import { DEFAULT_LOAD_ORDER } from '../protocols/resolution/load-order.js'
import { installPageReads } from './browsing/install-page-reads.js'
import { forgetEvents } from './verifier/forget-events.js'
import { forgetStats } from './verifier/forgotten-stats.js'
import { payKeyDebtsWhenReady } from './verifier/key-forget.js'
import { installStandards } from './standards/install-standards.js'
import { lendEarlierSettings } from '../packages/preinstalled.js'
import { alsoAfterEachPass, carryInputsOf } from './preinstalled/carry-inputs.js'
import { createPreviews } from './preview/install-previews.js'
import { installPasswordsCode } from './passwords/install-passwords-code.js'
import { installHeldSources } from './shell/install-held-sources.js'
import { resumePayments } from './payments/payments-subsystem.js'
import { installWalletPayments } from './payments/install-wallet-payments.js'
import { nodeSwitchRuns, startBuiltins } from './networks/builtins-runner.js'
import { endpointSourcesOf, gatherSourceFacts, gatherSourcesOf, installedRowsOf, loadOrderOf, modeOfEarlier, unrevoked, watchLoadOrder } from './integrations/builtins/loading.js'
import { migrateCarriedSettings } from './integrations/migrate-carried-settings.js'
import { carryAndMigrateLoadOrder } from './integrations/migrate-load-order.js'
import { isListedOrigin } from './integrations/listed-origins.js'
import { migrateScoreProvider } from './integrations/migrate-score-provider.js'
import { installSchemeRouting } from './scheme-routing/install-scheme-routing.js'
import { isDevEthName } from './dev/eth-resolver.js'
import { needsNoVerifierHost } from './shell/app-session.js'
import { siteKeepsData } from './site-storage/storage-kept-runner.js'
import type { Runtime } from './launch/start-launch.js'
import type { ShellWindowOptions } from './shell/window-options.js'
import { decideDefaultProfile, startsFromDefaultProfile } from './default-profile/profile-start.js'
import { diagnostics as runningDiagnostics, setPageClassifier, startDiagnostics } from './diagnostics/diagnostics-runner.js'
import { setWebsiteLookup } from './diagnostics/prompt-api-hook.js'
import { attachX11Vulkan, startX11Vulkan, x11VulkanWindowPainted, x11VulkanWindowShown } from './graphics/x11-vulkan-runner.js'
import { describeStartup, markStartup, noteStartupHook, printStartupLineAtCap } from './startup/startup-marks-runner.js'
import { createFatalExit } from './startup/fatal-exit.js'
import { endStartAtCritical, recordFatal } from './startup/record-fatal.js'

// Do not add `ozone-platform: x11` here: the GPU process crashes under XWayland.
// A window that never appears is `shell/window-frame.ts`'s `showOnce` (README.md, Design notes).

// Before any subsystem or hook exists (startup/fetch-stack.ts says why).
loadFetchStack()

// Before the first menu exists: Electron's menus ask it on every click (focus/focused-contents-guard.ts).
installFocusedContentsGuard()

// Before any subsystem runs: Electron applies this fallback reliably only when it is set ahead of the first session.
// Its own default carries `Electron/` and `orivon/` tokens, which is-electron checks and sign-in pages refuse.
app.userAgentFallback = chromeUserAgent(process.versions.chrome, process.platform)

// Command-line switches apply only if set before app.whenReady(), same as verifierSubsystem's own beforeReady --
// this one is not `.eth`-specific (dev-switches.ts), so it lives here rather than there.
for (const flag of devOnlySwitches()) app.commandLine.appendSwitch(flag)

// Always: a page's dns-prefetch hint would resolve a name here that a proxy or tunnel resolves far away (privacy/dns-prefetch-switch.ts).
disableDnsPrefetching(app.commandLine)

// Subsystems register in subsystems.ts (the append point), never here.
function report (failures: readonly SubsystemFailure[]): void {
  // Loud, never silent. A subsystem that failed to start may be a capability that is now enforcing nothing, and
  // handle-contracts.md's "What the shim must do" section (rule 2) makes it binding that error visibility in
  // security-relevant code is HIGHER than the default, not lower.
  for (const { name, phase, error } of failures) {
    console.error(`[orivon] subsystem "${name}" failed during ${phase}:`, error)
    // Noted as well, so a report from this run can be about it; one that fails before diagnostics starts is in the log only.
    const detail = failureDetail(error)
    noteProblem({ area: 'startup', summary: `Part of Orivon did not start: ${name}`, code: phase, ...(detail === undefined ? {} : { detail }) })
  }
}

const endProcess = createFatalExit({ exit: () => { app.exit(1) }, later: (run, ms) => { setTimeout(run, ms) } })

// A CRITICAL subsystem failing (today: the broker and the route) means the
// capability layer or the routing is dark -- a browser that only looks like it
// works is strictly worse than none: every orivon.* call from every app would be
// silently unroutable, with only a main-process console line as evidence. Fail
// loud instead (open-questions.md A51). True when it ended the start; checked
// after `afterReady` and again when the tail has ended, where the gate on web
// pages then never opens (startup/window-first.ts).
function stopOnCritical (failures: readonly SubsystemFailure[], isPrivate: boolean): boolean {
  const fatal = criticalFailureMessage([...failures])
  if (fatal === null) return false
  // The record the next start's bar offers a report for, and the integration hosts stopped: app.exit skips the orderly quit that would clear the run marker and close them.
  endStartAtCritical(fatal, {
    show: () => { dialog.showErrorBox('Orivon failed to start', startFailureText(fatal, { isPrivate, kiosk: app.commandLine.hasSwitch(KIOSK_FLAG.slice(2)), diagnosticsRunning: runningDiagnostics() !== undefined })) },
    end: endProcess
  })
  return true
}

// A change made within the debounce window of the browser closing (a starred
// page, a setting) must not be silently lost -- that is precisely what
// DebouncedWriter.flushAll() exists to prevent, so quit waits for it. A subsystem's
// own quit work (telemetry's last send) runs beside it and shares the same bound.
// Bounded, not indefinite: flushAll() itself never rejects (a slow or failed
// store reports its own failure), runBeforeQuit never rejects either, and the
// race below caps the wait so a stuck disk or a dead network turns into a lost
// change in that one store, or a skipped send, rather than a browser that
// will not close. The bound is generous relative to the 300ms debounce
// (WRITE_DEBOUNCE_MS) plus ordinary disk latency, and short enough that a
// user closing the window does not perceive a hang.
const QUIT_FLUSH_TIMEOUT_MS = 2000

async function flushStoresBeforeQuit (): Promise<void> {
  await Promise.race([
    Promise.all([DebouncedWriter.flushAll(), runBeforeQuit(subsystems).then(report)]),
    new Promise<void>((resolve) => setTimeout(resolve, QUIT_FLUSH_TIMEOUT_MS))
  ])
}

// Every way of quitting passes here: a quit command, the last window closing
// or the system asking. The first pass holds the quit while the stores flush,
// then quits again. A second quit during the wait joins the same pass.
let storesFlushed = false
let quitFlush: Promise<void> | undefined
app.on('before-quit', (event) => {
  if (storesFlushed) return
  event.preventDefault()
  quitFlush ??= flushStoresBeforeQuit().then(() => {
    storesFlushed = true
    app.quit()
  })
})

/** A private directory a crash left is removed a while after start, when nothing else needs the disk. */
const SWEEP_DELAY_MS = 20_000

/** `web-contents-created` takes a listener from each installer; past Node's default of ten it warns of a leak that is not one. */
const APP_LISTENER_ROOM = 24

export { recordFatal }

/** Starts the browser this process is. */
export function boot (runtime: Runtime): void {
  // The time since `launched` is the load of this file and its imports (startup/startup-marks.ts).
  markStartup('bootStart')
  // First of all, so the log holds everything this run printed and the marker is down before anything can fail.
  startDiagnostics({ dir: runtime.dir, isPrivate: runtime.isPrivate })
  // Read before any store or subsystem opens a file of the profile.
  decideDefaultProfile(runtime.dir, process.env)
  describeStartup({ firstRun: startsFromDefaultProfile(), electron: process.versions.electron, app: app.getVersion(), packaged: app.isPackaged })
  printStartupLineAtCap()
  // Before any session is made: a session opens the folder its name says, so the folders of the old names move first.
  moveLongNamedPartitionFolders(runtime.dir)
  app.setMaxListeners(Math.max(app.getMaxListeners(), APP_LISTENER_ROOM))
  // Chromium reads the feature at start, so the saved choice is read here, before the settings store exists.
  applyGlobalPrivacyControl(app.commandLine, readSettingBeforeReady(join(runtime.dir, 'settings.json'), 'privacy.globalPrivacyControl'))
  // The same, for the opt-in that gives an X11 session WebGPU (graphics/README.md).
  startX11Vulkan(runtime.dir)
  const beforeReadyFailures = runBeforeReady(subsystems, noteStartupHook)
  markStartup('beforeReadyDone')
  report(beforeReadyFailures)

  // A second start of this profile asks it to show itself, to open a window or a private session, and to open what it was given.
  // The ask can arrive while this one is still starting, so it waits for it. A private session takes no lock, so no second start reaches it.
  let opener: (request: LaunchRequest) => void = () => {}
  let markStarted: () => void = () => {}
  let started = false
  const startedUp = new Promise<void>((resolve) => { markStarted = () => { started = true; resolve() } })
  const requested: LaunchRequest[] = []
  const queueLaunch = (request: LaunchRequest): void => {
    requested.push(started ? request : atStartup(request))
    void startedUp.then(() => { for (const waiting of requested.splice(0)) opener(waiting) }).catch((error: unknown) => { console.error('[main] opening a queued launch request failed:', error) })
  }
  // A private session nobody started from another browser removes its own directory once its process is gone: Chromium
  // writes more as it quits, so a removal from inside would be undone. The sweep at a later start removes what is left.
  const madeDir = runtime.madeDir
  if (madeDir !== undefined) process.once('exit', () => { if (!removeAfterExit(madeDir, process.pid)) removePrivateDir(madeDir) })
  if (!runtime.isPrivate) {
    app.on('second-instance', (_event, argv, _workingDirectory, data) => { queueLaunch(readLaunchRequest(data, argv)) })
    // A flavour on an `orivon:` link that started this browser is a first-run hint; one that reaches a browser already open is not.
    offerFirstRunFlavour(flavourOfCommandLine(process.argv, app.isPackaged))
    // macOS hands a clicked link to the running app as an event; it joins the same queue.
    app.on('open-url', (event, url) => { handleOpenUrl(event, url, (urls, flavour) => { if (!started) offerFirstRunFlavour(flavour); queueLaunch({ kind: 'open', urls }) }) })
    // A document the system hands to the browser (the file manager's Open with, a drop on the dock icon) opens as the command line's would.
    app.on('open-file', (event, path) => { handleOpenFile(event, path, (urls) => { queueLaunch({ kind: 'open', urls }) }) })
  }

  // A private session ends with its last window on every platform: there is nothing to keep resident, and no window to bring back.
  app.on('window-all-closed', () => {
    if (runtime.isPrivate || process.platform !== 'darwin') app.quit()
  })

  void app.whenReady().then(async () => {
    markStartup('appReady')
    // A private session this process made for itself gets its preference files (the process ends here when one cannot be carried) and its extensions now, before any subsystem reads its folder; no window exists to hold up.
    if (runtime.extensionsFrom !== undefined) await Promise.all([carryPreferencesOrExit(runtime.extensionsFrom, runtime.dir, (code) => { app.exit(code) }), copyPrivateExtensions(runtime.extensionsFrom, runtime.dir), copyPrivatePicture(runtime.extensionsFrom, runtime.dir)])
    const ctx = createSubsystemContext(app, runtime.isPrivate, runtime.launch.kind === 'private' ? runtime.launch.tunnel ?? null : null, runtime.launch.kind === 'private' ? runtime.launch.identity : undefined)
    const afterReadyFailures = await runAfterReady(subsystems, ctx, noteStartupHook)
    markStartup('afterReadyDone')
    report(afterReadyFailures)

    if (stopOnCritical([...beforeReadyFailures, ...afterReadyFailures], runtime.isPrivate)) return

    const shell = createShellServices(app.getPath('userData'), runtime, ctx)
    // Wires every window's tab lifecycle into the extensions library (extensionsSubsystem.afterReady already constructed it, above) and
    // hands its icon requests the chrome view's own session.
    attachExtensionShell(ctx, shell, session.fromPartition(SHELL_PARTITION))
    // Published here, not by a subsystem: every subsystem's afterReady ran
    // during runAfterReady above, before shell.windows existed to answer
    // this at all (registry.ts's own doc on ctx.windowForSender). A consent
    // dialog resolves this LAZILY, well after this line runs, so publishing
    // it late is safe -- see requestGrantSubsystem.ts and manifest-hint.ts
    // for the thunks that read ctx.windowForSender only when a real dialog
    // is about to show one.
    publishWindowForSender(ctx, (sender) => shell.windows.findTab(sender)?.window.window)
    // The same lateness: the app-update offers look at open tabs and ask the chosen Web3 Score provider.
    publishOpenTabs(ctx, {
      on: (origin) => shell.windows.liveTabsOn(origin),
      origins: () => shell.windows.liveTabOrigins(),
      open: (url, from) => openBeside(shell.windows, url, from)
    })
    publishScoreVerdictFor(ctx, shell.scoreProvider.verdictFor)
    // Asked by every consent surface, long after this line: whether a site's high-risk rows are shown softened.
    publishScoreSofteningFor(ctx, createShellSoftening({ tabOn: (origin) => { const tabs = shell.windows.liveTabsOn(origin); return strictestTabOn(tabs, origin, { uncheckedHttpIn: (tab, site) => documentLoads.uncheckedHttpIn(tab, site), uncheckedHttpsIn })?.id }, siteTrustFor: (origin, tab) => shell.windows.focused()?.siteTrustFor?.(origin, tab), enabled: () => shell.settings.get('consent.softenForLevel4'), connectAtLevel4: () => shell.settings.get('wallet.connectAtLevel4') }))
    // The lookups behind a page's score and marks; the standards publish the score one as `websiteScore`.
    const websiteScore = installPageReads(ctx, shell, { isDevEthName, resolveEthContent: verifierEthContentCid })
    const carryOn = alsoAfterEachPass(lendEarlierSettings(carryInputsOf(ctx, { get: (key) => shell.settings.get(key), reset: (key) => { shell.settings.reset(key) }, set: (key, value) => { shell.settings.set(key, value) }, loaded: () => shell.settings.isLoaded() }))) // lent before anything can start a host; the switch is carried once the settings are read and the standards have put the rows there, and again as each pass that adds the packets ends (a packet added after the start's wait has its rows only then)
    const publishing = installStandards(ctx, { websiteScore, integrationScores: shell.scoreProvider, lightClientOff: lightClientSwitchedOff, verifier: { verifierCodePartition, verifierEthRpc, verifierIpfsFolder, verifierIpfsGet, verifierIpfsPins, verifierIpfsPublish, verifierNameForget, verifierNameRecords, verifierRecordFetch }, models: { fallbackToPerRequest: () => shell.settings.get('models.fallbackToPerRequest'), openSignInTab: (url) => openedInFront(shell.windows, url), historyRetention: { days: () => shell.settings.get('history.retentionDays'), onChange: (listener) => { shell.settings.onChange(({ key }) => { if (key === 'history.retentionDays') listener() }) } } }, profileFolder: ctx.app.getPath('userData'), windows: shell.windows, previews: createPreviews(shell.windows, { verifierIpfsGet, verifierIpfsPins }), publishRelaySet: ipfsPublishRelaySet, publishPort: { opens: ipfsOpenPort, yes: ipfsPublishPort.yes, reach: { mapping: ipfsPublishPort.mapping, tunnel: nodesRunThroughTunnel, settled: ipfsPublishPort.settled, port: ipfsPublishPort.port, via: ipfsPublishPort.via, punchable: ipfsPublishPort.punchable, punchFailed: ipfsPublishPort.punchFailed, fellBack: ipfsPublishPort.fellBack } }, announcing: ipfsKeepAnnounced, publishing: { node: ipfsPublishingNode, ask: async (deadlineMs) => await verifierIpfsPublishing(deadlineMs), awaken: verifierHostAwake, switchOn: ipfsKeepAnnounced, keyStorage: ipfsNodeKeyStorage }, retirementsOf: codeRetirementsOf, keptByOthersOf, forgets: forgetEvents, deletes: () => forgetStats.reading(), replaceSalt: () => { verifierStore().rotatePartitionSalt(); idleHost() } })
    // The saved logins answer `PASSWORD_0_1` for the browser's own chooser; no page can ask.
    installPasswordsCode(ctx, shell.passwords)
    // The wallet's codes, and the gate and sheet `orivon.pay`, a link a row reads as a payment and `window.webln` pay through.
    const paymentLinks = installWalletPayments(ctx, shell)
    // The verifier host reads names through the Ethereum nodes and the installed name resolvers in the person's order, so it follows every change of the registry that can move one.
    ctx.integrations?.onChange(ethereumNodesChanged)
    ctx.integrationHealth?.onChange(ethereumNodesChanged)
    followNameResolvers(ctx.integrations)
    ctx.integrations?.onChange(installedNodesChanged)
    // A link of a scheme an app declares can open in that app, and one a row reads as a payment opens the sheet, once the windows that show it exist.
    installSchemeRouting(ctx, shell, paymentLinks)
    // A refusal the person should read, drawn in the window they are using.
    publishShowNotice(ctx, ({ title, message }) => { void askQuestion({}, { kind: 'notice', title, message, buttons: ['OK'], cancelId: 0 }).catch((error: unknown) => { console.error('[main] showing a notice failed:', error) }) })
    // Before the first window, so it opens in the chosen theme with the chosen bookmarks bar rather than changing after it is on screen, and so a page
    // starred in the first moments is added to the bookmarks on disk, not to an empty tree the file then replaces.
    await Promise.all([shell.settings.load(), shell.searchEngines.load(), shell.shortcutStore.load(), shell.windowState.load(), shell.zoomStore.load(), shell.session.load(), shell.bookmarks.load()])
    markStartup('storesLoaded')
    carryOn() // the earlier switch is read from the settings file, so it is carried only once the file is read: before this line every setting reads as its default
    // The node's settings belong to the package that holds them: what an earlier version kept moves once the file is read (before this line every setting reads as its default), and a change applies at once.
    watchNodeSettings(shell.settings, { publishingChanged: () => publishing?.settingsChanged(), portChanged: ipfsPublishPort.changed, nodeChanged: ipfsSettingsChanged })
    // A picture left over by a run that ended before its setting was saved goes, now that the setting is known.
    shell.newTabBackground.reconcile().catch((error: unknown) => { console.error('[orivon] the new tab picture could not be reconciled:', error) })
    const seeded = seedClosedStack(shell.closedTabs, shell.session.previous())
    // The windows of a run that crashed stay in the session file while they wait on the stack to be restored.
    if (shell.session.previous()?.clean === false) {
      shell.session.carry(() => shell.closedTabs.list().flatMap((entry) => entry.kind === 'window' && seeded.includes(entry.id) ? [entry.window] : []))
    }
    applyThemeSetting(shell.settings, nativeTheme)
    // The proxy an app can be routed through is the saved one until now; from here the setting itself.
    ctx.routes?.followSettings(shell.settings)
    // The domains found for a proxy go with its address.
    foundDomains()?.followProxy(shell.settings)
    // The verifier is configured, and then the packages this build carries are added: the standards are installed and the verifier answers, so each packet is checked as a runtime install is
    // (a packet whose check reads through another packet's provider finds it once that one is added). The first window waits for the pass, at most `PACKETS_LAUNCH_WAIT_MS`.
    // Ethereum's and Gnosis Chain's servers as the person chose them. Their addresses may hold a key: each is noted for the log and report scrub before anything is printed.
    const { ethServers, gnosisServers, noteEthServers, noteGnosisServers } = chainServers(shell.settings, noteSecret)
    // The host starts only when a .eth address is needed, by which time the settings have been read: the person's choice reaches it.
    const rowEndpoints = installRowEndpoints(() => ctx.integrations?.entries() ?? [])
    const fromTheBuild = preinstalledOrigins()
    configureVerifier({
      lightClientEnabled: () => nodeSwitchRuns(shell.settings),
      windows: () => shell.windows.all(),
      servedFromCache: needsNoVerifierHost,
      siteKeepsData,
      loadOrder: () => ctx.integrations === undefined ? DEFAULT_LOAD_ORDER : loadOrderOf(ctx.integrations.entries()),
      endpointSources: () => ctx.integrations === undefined ? [] : endpointSourcesOf(unrevoked(ctx.integrations.entries(), ctx.integrations.revocationOf)),
      gatherSources: () => ctx.integrations === undefined ? [] : gatherSourcesOf(unrevoked(ctx.integrations.entries(), ctx.integrations.revocationOf)),
      gatherSourceOf: (row) => ctx.integrations === undefined ? undefined : gatherSourceFacts(unrevoked(ctx.integrations.entries(), ctx.integrations.revocationOf), row),
      protocolRows: () => ctx.integrations === undefined ? [] : rowSourcesOf(ctx.integrations),
      protocolProviderOf: (handle, scheme, scope, chosen) => ctx.integrations === undefined ? undefined : protocolProviderOf([ctx.integrations], handle, scheme, scope, undefined, chosen),
      protocolRowOf: (handle, scheme, chosen, call) => ctx.integrations === undefined ? undefined : protocolRowOf([ctx.integrations], handle, scheme, call === undefined ? undefined : rowEndpoints(call), chosen),
      installedRows: () => ctx.integrations === undefined ? {} : installedRowsOf(ctx.integrations.entries(), (origin) => fromTheBuild.has(origin)),
      integrationEntries: () => ctx.integrations === undefined ? [] : unrevoked(ctx.integrations.entries(), ctx.integrations.revocationOf),
      portHolder: { of: (principal, port) => portHolderOf(ctx.broker?.app, principal, port), onChange: (listener) => ctx.broker?.app.onListenersChanged(listener) ?? (() => {}) },
      ipfsLookupService: () => nodeSettings().lookupService(),
      ipfsPublishRelay: () => nodeSettings().publishRelay(),
      ipfsKeepAnnounced: () => nodeSettings().keepAnnounced(),
      ipfsOpenPort: () => shell.settings.get('web3.ipfsOpenPort'),
      swarmNodeEnabled: () => ctx.integrations === undefined || modeOfEarlier(ctx.integrations.entries(), ctx.integrationInstall?.rowCarries ?? [], 'swarm-node') !== 'off',
      nodesFollowTunnel: () => shell.settings.get('network.tunnel.nodes'),
      ethServers: () => ethServers(),
      gnosisServers: () => gnosisServers()
    })
    await ctx.integrationInstall?.addPackets?.()
    // The slow tail (the route's first read of the system's settings, loading the extensions) starts here, after the packages the build carries are added (a packet may
    // carry an extension, which the tail then loads with the rest, before web pages may load), and is not awaited: the window below is made while it runs, and the start
    // ends when it has (startup/window-first.ts; DESIGN.md in startup/ says why each interleaving is safe).
    const tail = startTail({
      afterWindow: async () => await runAfterWindow(subsystems, ctx, noteStartupHook),
      report,
      stopOnCritical: (failures) => stopOnCritical(failures, runtime.isPrivate),
      openWebContent: async () => { openWebContent(); await webContentReady(); markStartup('webContentReady') },
      mark: markStartup
    })
    // A Web3 Score provider or a load order the settings file still holds is brought into the registry, which keeps both.
    if (ctx.integrations !== undefined) {
      // Read once the build's packages are added (the install subsystem awaits them), so the rows of a listed provider are in the registry.
      const listedNames = ctx.integrationInstall?.packageNames
      const listed = { holds: (origin: string) => isListedOrigin(listedNames, origin), declarations: ctx.integrationInstall?.listedDeclarations ?? [] }
      shell.scoreSources.override(migrateScoreProvider({ service: ctx.integrations, settings: shell.settings, listed, isDevEthName }).override)
      // What the person kept for an earlier build's built-in rows goes to the rows of the packets that took them over, then the settings file's order, if it still holds one, then the settings an earlier build kept (a service turned off, a source chosen): none undoes the one before it, unless the setting yields to the order.
      const carries = ctx.integrationInstall?.rowCarries ?? []
      const order = carryAndMigrateLoadOrder({ service: ctx.integrations, settings: shell.settings, carries })
      if (order !== 'refused') migrateCarriedSettings({ service: ctx.integrations, settings: shell.settings, carries, orderBrought: order === 'migrated' })
    }
    // The built-in integrations that mirror a setting or an extension follow it from here, and report the health of the nodes the settings switch.
    startBuiltins(shell.settings, ctx, () => { shell.searchEngines.announce() })
    // The extensions installed before this start have their rows in the registry from here.
    restoreExtensionEntries(createExtensionEntries(() => ctx.integrations), ctx.extensions?.list() ?? []).catch((error: unknown) => { console.error('[main] putting back the rows of the installed extensions failed:', error) })
    // An integration that asked for Background execution starts with the browser, once the standards can make the channel of its host and the start has set the route's sessions.
    webContentReady().then(async () => { await ctx.integrationHost?.launch() }).catch((error: unknown) => { console.error('[main] starting the background integrations failed:', error) })
    // With "Keep tunneled sites separate" off, the tunnel profiles' cookies follow the default session's.
    installCookieMirror({ settings: shell.settings, isPrivate: runtime.isPrivate, userData: app.getPath('userData') })
    // The IPFS node is started at launch, without a page asking, when it held something published the last time: the settings it starts by are read now.
    publishing?.resume().catch(() => {})
    // The lasting addresses a Delete could not reach the node to remove are removed the next time the node runs, which is started for them once when it must.
    if (!ctx.privateSession) payKeyDebtsWhenReady(ipfsPublishingNode, lastingAddresses)
    // A site holding a broad grant it was not asked about for a server's files is held back from one, and asked about when it is opened: the broker exists now.
    installHeldSources(ctx, shell)
    // Where IPFS is read from, and whether the light client runs, apply at once: the node and the verifier host start again from the new choice. The watch tells of changes made after it, so a host built before the registry held its rows is settled here.
    const watched = ctx.integrations
    if (watched !== undefined) { watchLoadOrder(watched, loadOrderChanged, () => rowSourcesOf(watched).map((each) => each.handle)); settleInstalledSources() }
    shell.settings.onChange(({ key }) => {
      if (key === 'web3.ipfsOpenPort') { publishing?.settingsChanged(); ipfsPublishPort.changed(); ipfsSettingsChanged('port') }
      else if (key === 'web3.nodeLightClient') lightClientSettingChanged()
      // The exact keys: `web3.ethGatewayRedirect` starts with the same letters and has nothing to do with the servers.
      else if (key === 'web3.ethServers' || key === 'web3.ethRpcs' || key === 'web3.ethBeacon') { noteEthServers(); ethServersChanged() }
      else if (key === 'web3.gnosisServers' || key === 'web3.gnosisRpcs' || key === 'web3.gnosisBeacon') { noteGnosisServers(); gnosisServersChanged() }
      else if (key === 'network.tunnel.nodes') tunnelDefaultChanged()
    })
    const internalPages = startInternalPages(shell, ctx)
    attachX11Vulkan(shell.settings, () => { shell.internalPages.publish('graphics.changed', undefined, ['settings']) })
    setPageClassifier((contents) => ({ internalPage: shell.internalPages.pageOf(contents), isTab: shell.windows.findTab(contents) !== null }))
    // The report counts a LanguageModel word under websites when its page is no registered Web3site: the broker exists now.
    const registeredAt = ctx.broker?.app
    if (registeredAt !== undefined) setWebsiteLookup((origin) => !registeredAt.isRegisteredSync(origin))
    // Another profile's own process can rename, add, remove or start one -- profiles-watcher.ts's own header on why this is the one store the
    // filesystem itself has to announce.
    shell.profiles.startWatching()
    app.once('will-quit', () => { shell.profiles.stopWatching() })
    shell.commands.bind({ services: shell, openWindow: (options) => { createShellWindow(ctx, shell, options) }, displays: () => screen.getAllDisplays(), quit: () => { app.quit() } })
    installShortcuts(app, shell.shortcuts, shell.windows, shell.commands, ctx.extensions?.commandKeys)
    installZoom(app, shell.windows, shell.zoom)
    installShellStyle(app, shell.settings, { shellSession: session.fromPartition(SHELL_PARTITION), internalSession, dashboardUrl: resolveDashboardUrl() })
    installSpellcheck(app, shell.windows, shell.settings)
    installHistory(app, shell.windows, shell.internalPages, shell.history)
    provideHistoryToHostSeam(shell.history)
    runShellInstallers(app, shell, ctx, runtime)
    installDownloads(app, { windows: shell.windows, downloads: shell.downloads, defaultSession: session.defaultSession, discardHeldAtQuit: runtime.isPrivate })
    installDownloadsPeek(shell)
    registerNewTabIpc(resolveDashboardUrl(), shell.windows, shell.bookmarks, shell.featured, shell.newTabBackground, newTabUpdate(shell.browserUpdate, shell.settings, shell.kiosk), () => ctx.dashboard, () => ctx.newTabWidgets)
    if (!runtime.isPrivate) {
      app.once('will-quit', () => { runtime.profiles.clearRunning(runtime.profileId) })
      setTimeout(() => { sweepPrivateDirs(); runtime.profiles.sweepDeleted() }, SWEEP_DELAY_MS).unref()
    }
    opener = (request) => {
      answerLaunch(request, shell.windows.focused(), {
        create: (options) => { createShellWindow(ctx, shell, options) },
        openPrivate: (urls) => shell.profiles.openPrivate(urls),
        kiosk: shell.kiosk
      })
    }
    // The launch's first window shows with the new-tab page (or the page a private session opens on) and nothing that loads
    // a web page: what the plan opens in it waits for the gate on web pages, which the tail opens once the route has set
    // every session and every enabled extension is loaded (startup/window-first.ts). Until then the window has no tab when
    // the plan fills one, and the session file is held, so a start that ends early keeps the previous session.
    const createFirstWindow = (plan: ShellWindowOptions, own: ShellWindowOptions, news: () => Promise<boolean>): { readonly fill: () => Promise<void> } => {
      const { first: planned, after, ...rest } = plan
      // A first tab that is a local file needs the binary's fuse read, which nothing else at start-up does: started now, read when the plan is filled.
      const fuse = plan.localFiles === true ? fileProtocolFuse() : undefined
      const release = planned === undefined ? undefined : shell.session.hold()
      markStartup('firstWindowStart')
      // firstOfLaunch: true -- the ONLY createShellWindow call ORIVON_WINDOW_NO_FOCUS=1 may leave
      // unfocused (window-options.ts's own doc); every other window this process opens always takes focus.
      const window = createShellWindow(ctx, shell, { ...rest, ...own, ...(planned === undefined ? {} : { first: () => {} }), firstOfLaunch: true, shown: x11VulkanWindowShown, painted: x11VulkanWindowPainted })
      markStartup('firstWindowCreated')
      const asked = news()
      const fill = async (): Promise<void> => {
        await fuse
        const tabs = shell.windows.all().find((entry) => entry.window === window)?.tabs
        // A window closed before it was filled is not refilled, and the hold stays: nothing of the previous session was opened, so the file keeps it.
        if (tabs === undefined) return
        try {
          planned?.(tabs)
          // With the plan's tabs in, the front one is the first tab (createShellWindow marks it when the window made one itself).
          if (planned !== undefined) tabs.activeWebContents()?.once('did-stop-loading', () => { markStartup('firstTabLoaded') })
          // The rest of a restored session, once the first window has its tabs and a second launch may be answered.
          try { after?.(window) } catch (error) { console.error('[orivon] restoring the other windows failed:', error) }
          // The first start of a newer version shows what it changed, once, in front of what the window opened on.
          if (await asked) tabs.openInternal('about', '/whats-new')
        } finally {
          release?.()
        }
      }
      return { fill }
    }
    // Marked started only once the first window is filled, never before: a second launch arriving earlier would run the
    // opener with a window that has none of its tabs yet, or with no window open, creating one of its own -- two windows for
    // one launch. endStart marks it even when the window cannot be made, so a failure does not strand a second launch.
    const begin = async (open: () => Promise<ReturnType<typeof createFirstWindow>>): Promise<void> => {
      await endStart(tail, open(), markStarted)
    }
    if (runtime.isPrivate) {
      await begin(async () => {
        // A private session begins with the page that says what it does, and has no welcome screen: it is the person's own second browser.
        const plan = firstWindowOptions({ services: shell, isPrivate: true, argv: process.argv, packaged: app.isPackaged })
        return createFirstWindow(plan, plan.first === undefined ? { first: (tabs) => { tabs.openInternal('private') } } : {}, async () => false)
      })
    } else {
      await begin(async () => {
        // Only this first window can open on the welcome screen: the macOS
        // 'activate' below recreates a window in a process that has already shown it.
        // A package tagged for an app opens it, after the welcome screen, on the first run of a new profile.
        const afterWelcome = startFirstRunFlavour(shell, runtime.dir, runtime.launch.kind === 'default', process.argv, process.env, process.execPath)
        const plan = firstWindowOptions({ services: shell, isPrivate: false, argv: process.argv, packaged: app.isPackaged, displays: screen.getAllDisplays(), openWindow: (options) => { createShellWindow(ctx, shell, options) } })
        const intro = afterWelcome.wrap(plan.intro ?? await planIntro(process.env['ORIVON_INTRO'], app.getPath('userData'), { offered: welcomeOffersTelemetry, renewal: telemetryRenewal, choose: async (on) => { await setTelemetryOn(on, 'welcome') } }))
        const firstWindow = createFirstWindow(plan, { intro }, async () => await whatsNewDue(app.getPath('userData')))
        afterWelcome.windowOpened(intro)
        // Registered as soon as the window exists: a macOS dock click before the tail has run opens a window of its own.
        app.on('activate', () => {
          if (BaseWindow.getAllWindows().length === 0) createShellWindow(ctx, shell)
        })
        return firstWindow
      })
      // What a previous run left in flight: a signature that is due is asked over the wallet's page in this window.
      resumePayments()
    }
    // Nothing the first window needs: it waits until the start has ended instead of delaying the window (startup/after-start.ts).
    afterStart([
      { name: 'launcher entries', run: () => { runShellAfterStart(app, shell, ctx, runtime) } },
      { name: 'history retention', run: () => { shell.history.prune() } },
      { name: 'orphaned app partitions', run: internalPages.cleanOrphanedAppPartitions },
      // Hashes the files of each installed app, one after the other, so the first open of one rarely waits for it (loader/electron/deferred-verification.ts).
      { name: 'installed apps', run: verifyDeferredTrees }
    ])
  }).catch((error: unknown) => { console.error('[main] starting up failed:', error) })
}
