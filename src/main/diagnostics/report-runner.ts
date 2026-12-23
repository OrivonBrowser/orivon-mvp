// The Electron side of the report page: reads the facts about this computer and build, sends over the network,
// writes the clipboard, runs the crash tests and opens the notice. The decisions are report-domain.ts's.
import { randomBytes } from 'node:crypto'
import { cpus, freemem, homedir, release, totalmem } from 'node:os'
import { app, clipboard, net, screen } from 'electron'
import type { WebContents } from 'electron'
import { devModeEnabled } from '../dev/dev-mode.js'
import { currentOzonePlatform, x11VulkanReading } from '../graphics/x11-vulkan-runner.js'
import { isFoundHost } from '../route/tunnel-domains-subsystem.js'
import { secureDnsAnswering, secureDnsHistory } from '../privacy/install-privacy-net.js'
import { ownFetch } from '../route/own-requests.js'
import { startupRecord } from '../startup/startup-marks-runner.js'
import { networkServiceRestart } from '../sessions/network-service-hold.js'
import { cookieMirrorStatus } from '../route/cookie-mirror/mirror-status.js'
import { currentNameRelayStatus } from '../route/name-relay/relay-status.js'
import { mirrorStatus } from '../route/proxy-mirror/mirror-status.js'
import type { SubsystemContext } from '../registry.js'
import type { ShellServices } from '../shell/shell-services.js'
import { tabChoiceCounts } from '../shell/tab-tunnel-facts.js'
import { IS_TEST_BUILD, ingestBaseUrl, modeInputsFromEnv, testOverrides } from '../../telemetry/mode.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { memoryInputOf, memoryOf } from './process-memory.js'
import { BUILD_COMMIT } from './build-commit.js'
import { currentBareWorkers } from '../bare/bare-report.js'
import { agentReading, agentTaskReading, refreshAgentReading } from './agent-hook.js'
import { promptApiReading } from './prompt-api-hook.js'
import { buildDiagnostics, reportedSettings, siteAnswerCounts } from './diagnostics-facts.js'
import { appSocketReadings, budgetChangeReadings, meteredReadings, tlsListenerReadings } from './metered-readings.js'
import type { DiagnosticsFacts } from './diagnostics-facts.js'
import { currentChannel, diagnostics, mainStalls } from './diagnostics-runner.js'
import { readDumpBase64 } from './dump-files.js'
import { integrationScoreReadings } from './integration-score-hook.js'
import { loadReadings } from './load-hook.js'
import { nameChangeReading, nameJudgementReading } from './name-change-hook.js'
import { nameLookupReading } from './name-lookup-hook.js'
import { schemeAppsReading } from './scheme-apps-hook.js'
import { siteLimitReading } from './site-limit-hook.js'
import { pinFormatReadingNow } from './pin-format-hook.js'
import { confirmCallsReading } from './confirm-each-call-hook.js'
import { nameRouterReading } from './name-router-hook.js'
import { sendReading } from './send-lookup-hook.js'
import { networkReadings } from './network-hook.js'
import { tunnelReadings, tunnelWord } from './tunnel-hook.js'
import { webFetchReading } from './web-fetch-hook.js'
import { integrationHostsReading } from './integration-hosts-hook.js'
import { packageSections } from './package-sections.js'
import { integrationDetails, integrationReports } from './integration-reports.js'
import { readInstalledPinCounts } from './pin-reading.js'
import type { Post } from './report-channel.js'
import { reportDomain } from './report-domain.js'
import type { TestKind } from './report-domain.js'
import { SentStore } from './sent-reports.js'
import { join } from 'node:path'
import { deferUntilWebReady } from '../startup/web-ready.js'
import { systemRoots } from '../../protocols/system-roots.js'

function id32 (): string {
  return randomBytes(16).toString('hex')
}

const post: Post = async (url, body, timeoutMs) => {
  // Through the tunnel while the whole browser is on it, or not at all.
  const response = await ownFetch(async (target, init) => await net.fetch(target, init))(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(timeoutMs) })
  // Only the status is read: the server's answer to a report is its status and nothing else.
  return { status: response.status }
}

/** Reports go where telemetry does, but not under its switches: sending one is the person's own act. */
function base (): string {
  return ingestBaseUrl(IS_TEST_BUILD, testOverrides().url, modeInputsFromEnv(process.env, devModeEnabled(), false).development)
}

/** Every origin's connection counts, or none: a report that cannot read them is still a report. */
function readAppSockets (broker: SubsystemContext['broker']): ReturnType<typeof appSocketReadings> {
  if (broker === undefined) return []
  try {
    return appSocketReadings(broker.app.registeredOriginsSync().map((origin) => broker.app.socketUsageSync(origin)))
  } catch {
    return []
  }
}

function readMetered (broker: SubsystemContext['broker']): ReturnType<typeof meteredReadings> {
  if (broker === undefined) return []
  try {
    return meteredReadings(broker.use.budgets.readings())
  } catch {
    return []
  }
}

function readBudgetChanges (broker: SubsystemContext['broker']): ReturnType<typeof budgetChangeReadings> {
  if (broker === undefined) return []
  try {
    return budgetChangeReadings(broker.use.budgets.changes())
  } catch {
    return []
  }
}

/** The TLS listeners every app holds, or none: read as `readAppSockets` is, from the broker's own report of them. */
function readTlsListeners (broker: SubsystemContext['broker']): ReturnType<typeof tlsListenerReadings> {
  if (broker === undefined) return []
  try {
    return tlsListenerReadings(broker.app.registeredOriginsSync().flatMap((origin) => broker.app.tlsListenersSync(origin)))
  } catch {
    return []
  }
}

async function readProcesses (): Promise<DiagnosticsFacts['processes']> {
  const metrics = app.getAppMetrics()
  const memory = await memoryOf(metrics.map(memoryInputOf))
  return metrics.map((metric) => ({ type: metric.type, memoryKb: memory.get(metric.pid) ?? metric.memory.workingSetSize }))
}

async function readFacts (services: ShellServices, ctx: SubsystemContext): Promise<DiagnosticsFacts> {
  // Read beside the rest: the memory of every process takes the kernel a few milliseconds each.
  const processes = readProcesses()
  await refreshAgentReading()
  const gpuInfo = await app.getGPUInfo('basic').catch(() => undefined)
  const windows = services.windows.all().filter((window) => !window.window.isDestroyed())
  const processors = cpus()
  const broker = ctx.broker
  const loader = ctx.loader
  return {
    commit: BUILD_COMMIT,
    channel: currentChannel(),
    versions: { electron: process.versions.electron, chromium: process.versions.chrome, node: process.versions.node, v8: process.versions.v8 },
    packaged: app.isPackaged,
    uptimeSec: process.uptime(),
    system: {
      platform: process.platform,
      release: release(),
      arch: process.arch,
      cpus: processors.length,
      cpuModel: processors[0]?.model ?? '',
      memoryMb: Math.round(totalmem() / 1048576),
      freeMemoryMb: Math.round(freemem() / 1048576),
      locale: app.getLocale(),
      session: process.env['XDG_SESSION_TYPE'] ?? '',
      desktop: process.env['XDG_CURRENT_DESKTOP'] ?? '',
      ozone: currentOzonePlatform()
    },
    gpuStatus: app.getGPUFeatureStatus(),
    x11Vulkan: x11VulkanReading(),
    webgpuSites: { default: String(services.settings.get('sites.webgpu')), ...siteAnswerCounts(services.siteSettings.entries(), 'webgpu') },
    gpuInfo,
    displays: screen.getAllDisplays().map((display) => ({ width: display.size.width, height: display.size.height, scaleFactor: display.scaleFactor })),
    processes: await processes,
    browser: {
      windows: windows.length,
      tabs: windows.reduce((sum, window) => sum + window.tabs.getState().tabs.length, 0),
      privateSession: services.isPrivate,
      tunnels: { tabs: tabChoiceCounts(services.windows, tunnelWord) },
      networkService: networkServiceRestart.counts(),
      mainStalls: mainStalls(),
      systemProxy: mirrorStatus(),
      nameRelay: currentNameRelayStatus(),
      nameRouter: nameRouterReading(),
      signIns: cookieMirrorStatus(),
      extensions: (ctx.extensions?.list() ?? []).map(({ id, name, version, enabled }) => ({ id, name, version, enabled })),
      appSockets: readAppSockets(broker),
      metered: readMetered(broker),
      budgetChanges: readBudgetChanges(broker),
      siteLimits: siteLimitReading(),
      confirmCalls: confirmCallsReading(),
      aiAgent: agentReading(),
      tlsListeners: readTlsListeners(broker),
      bareWorkers: await currentBareWorkers(),
      settings: reportedSettings((key) => services.settings.get(key)),
      nameChanges: nameChangeReading(),
      nameJudgements: nameJudgementReading(),
      nameLookups: nameLookupReading(),
      walletSends: sendReading(),
      pinFormat: pinFormatReadingNow(),
      promptApi: promptApiReading(),
      systemSchemeApps: await schemeAppsReading(),
      installedPins: await readInstalledPinCounts(app.getPath('userData'), loader === undefined ? undefined : async (origin) => await loader.pinFor(origin)),
      secureDnsAnswering: secureDnsAnswering(),
      secureDnsSince: secureDnsHistory() ?? null,
      extraRoots: systemRoots.count()
    },
    networks: networkReadings(),
    tunnels: tunnelReadings(),
    integrationScores: integrationScoreReadings(),
    integrationHosts: integrationHostsReading(),
    webFetch: webFetchReading(),
    packages: packageSections(),
    integrationReports: integrationReports(),
    loads: loadReadings(),
    crashes: diagnostics()?.crashes() ?? [],
    problems: diagnostics()?.problems() ?? [],
    startup: startupRecord()
  }
}

/** Opens a tab and ends its page process the way a crash does, deferred so the click that asked returns first. */
function crashATab (services: ShellServices, page: WebContents): void {
  const owner = services.windows.findOwner(page)
  if (owner === undefined) return
  // Before web pages may load `createTab` answers the tab in front, which is this page: the crash waits for its own tab.
  if (deferUntilWebReady(() => { crashATab(services, page) })) return
  const target = owner.tabs.liveWebContents(owner.tabs.createTab('about:blank'))
  if (target === undefined) return
  const crash = (): void => { setTimeout(() => { if (!target.isDestroyed()) target.forcefullyCrashRenderer() }, 0) }
  if (target.isLoading()) target.once('did-stop-loading', crash)
  else crash()
}

function runTest (services: ShellServices, kind: TestKind, page: WebContents): void {
  if (kind === 'renderer') {
    crashATab(services, page)
  } else if (kind === 'main-error') {
    // Thrown from a timer, the way a real bug in the main process reaches the process: start.ts's handler records it and exits.
    setTimeout(() => { throw new Error('Test crash: thrown on purpose from orivon://report') }, 100)
  } else {
    setTimeout(() => { process.crash() }, 100)
  }
}

export function reportDomainFor (services: ShellServices, ctx: SubsystemContext): InternalDomain {
  // A report never waits for the store: it is read ahead, off this thread.
  systemRoots.count()
  // A report never waits for the store: it is read ahead, off this thread.
  systemRoots.count()
  const service = diagnostics()
  const sent = new SentStore(join(app.getPath('userData'), 'diagnostics'))
  return reportDomain({
    isPrivate: services.isPrivate,
    version: app.getVersion(),
    home: homedir(),
    ignoreCase: process.platform === 'win32',
    crashes: {
      crashes: () => service?.crashes() ?? [],
      crash: (id) => service?.crash(id),
      dumpOf: (record) => service?.dumpOf(record),
      markReported: (crashId, reportId) => { service?.markReported(crashId, reportId) }
    },
    sent: { all: () => sent.all(), add: (entry) => { sent.add(entry) }, remove: (reportId) => { sent.remove(reportId) } },
    diagnostics: async (adapter) => buildDiagnostics(await readFacts(services, ctx), adapter),
    problemLine: (id) => service?.problemLineOf(id),
    logSource: (crash) => service?.logSourceOf(crash) ?? 'current',
    logLines: (source) => service?.logLinesFrom(source) ?? [],
    readDump: readDumpBase64,
    agentTask: agentTaskReading,
    integrationDetails,
    isFoundHost,
    newReportId: id32,
    post,
    base,
    now: Date.now,
    copy: (text) => { clipboard.writeText(text) },
    openNotice: (page) => { services.windows.findOwner(page)?.tabs.openInternal('settings', '/privacy') },
    runTest: (kind, page) => { runTest(services, kind, page) }
  })
}
