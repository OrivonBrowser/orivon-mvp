// The `diagnostics` block of a report: what this computer and this build are, shaped from facts main has already
// read. Every field is a plain number, a flag, or a short name; there is no address, path or free text in it, except the
// words Orivon itself showed for a failure it noted (problem-notes.ts) and the status word of each node it runs, and the
// notice lists the groups (docs/privacy/notice.md, "Bug reports you send"). Pure, so the shape is tested.
import type { X11Reading } from '../graphics/x11-vulkan.js'
import type { HybridReading } from '../graphics/wayland-hybrid.js'
import { agentSummary } from './agent-summary.js'
import type { AgentAsksReading, AgentModeReading } from './agent-summary.js'
import { tunnelWord } from './tunnel-hook.js'
import { SETTINGS } from '../settings/schema.js'
import type { SettingKey } from '../settings/schema.js'
import type { AutoState } from '../self-update/auto-update-view.js'
import type { RestartCounts } from '../sessions/network-service-restart.js'
import type { CookieMirrorStatus } from '../route/cookie-mirror/mirror-status.js'
import type { MirrorStatus } from '../route/proxy-mirror/mirror-status.js'
import type { NameRelayStatus } from '../route/name-relay/relay-status.js'
import type { StartupRecord } from '../startup/startup-marks.js'
import { newest } from './crash-records.js'
import type { CrashKind, CrashRecord } from './crash-records.js'
import { declaredCallsStated, nameJudgementsStated } from './declared-call-hook.js'
import { statedSections } from './package-sections.js'
import type { ReportSection } from './package-sections.js'
import type { IntegrationReport } from './integration-reports.js'
import type { DeclaredCalls, NameJudgements } from './declared-call-hook.js'
import { nameLookupsStated } from './name-lookup-hook.js'
import { schemeAppsStated } from './scheme-apps-hook.js'
import { siteLimitStated, type SiteLimitCounts } from './site-limit-hook.js'
import { confirmCallsStated } from './confirm-each-call-hook.js'
import { forgetOwedStated } from './forget-owed-hook.js'
import { pinCountsStated } from './pin-reading.js'
import type { PinCounts } from './pin-reading.js'
import type { ForgetOwedReading } from './forget-owed-hook.js'
import type { ConfirmCallCounts } from './confirm-each-call-hook.js'
import { nameRouterStated } from './name-router-hook.js'
import type { NameRouterReading } from './name-router-hook.js'
import { pinFormatStated } from './pin-format-hook.js'
import type { PinFormatReading } from './pin-format-hook.js'
import type { NameLookups } from './name-lookup-hook.js'
import { sendsStated } from './send-lookup-hook.js'
import type { SendCounts } from './send-lookup-hook.js'
import type { ProblemNote } from './problem-notes.js'
import { gpuDevicesOf, gpuFeaturesOf } from './gpu-reading.js'
import type { AppSocketReading, BudgetChangeReading, MeteredReading, TlsListenerReading } from './metered-readings.js'
import type { PromptApiReading } from './prompt-api-hook.js'
import type { StallCounts } from './main-stalls.js'
import { webGpuState, x11VulkanReadingOf } from './webgpu-state.js'
import type { AdapterReading, WebGpuReason, WebGpuStateName } from './webgpu-state.js'

/** What the person told sites about WebGPU (`sites.webgpu`, the per-site kind `webgpu`): the default, and how many sites are allowed and blocked. Counts only, never which sites. */
export interface WebGpuSitesReading {
  readonly default: string
  readonly allowed: number
  readonly blocked: number
}

/** How many sites hold an `allow` and how many a `block` for `kind`, from the per-site answers. */
export function siteAnswerCounts (entries: ReadonlyArray<{ readonly kind: string, readonly value: string }>, kind: string): { readonly allowed: number, readonly blocked: number } {
  let allowed = 0
  let blocked = 0
  for (const entry of entries) {
    if (entry.kind !== kind) continue
    if (entry.value === 'allow') allowed++
    else if (entry.value === 'block') blocked++
  }
  return { allowed, blocked }
}

export type Channel = 'development' | 'source' | 'appimage' | 'linux-package' | 'windows' | 'macos'

export interface ChannelInputs {
  readonly development: boolean
  readonly packaged: boolean
  readonly platform: string
  readonly appImage: boolean
}

/** How this copy of Orivon was started and installed. */
export function channelOf (inputs: ChannelInputs): Channel {
  if (inputs.development) return 'development'
  if (!inputs.packaged) return 'source'
  if (inputs.platform === 'win32') return 'windows'
  if (inputs.platform === 'darwin') return 'macos'
  return inputs.appImage ? 'appimage' : 'linux-package'
}

export interface ProcessReading {
  readonly type: string
  /** The process's own memory, in kilobytes (`process-memory.ts`). */
  readonly memoryKb: number
}

export interface DisplayReading {
  readonly width: number
  readonly height: number
  readonly scaleFactor: number
}

/** One card of the Available networks popup, as it shows it: words and a flag, never an address or a message. */
export interface NetworkReading {
  /** Which card: `nym` for the tunnel kept under that key, the name of a node a package of the build carries, or `installed` for any other node. */
  readonly id: string
  /** The status word on its card: `Running`, `Starting`, `Syncing`, `Asleep`, `Off`, `Not running`, `Needs setup` or `Needs your OK`. */
  readonly status: string
  /** How the card counts: `ok`, `busy`, `bad` or `idle`. */
  readonly tone: string
  /** The person's switch for it. */
  readonly on: boolean
  /** How a node's connections fare at the proxy the system sets: `through` it, or stopped by a `sign-in` nobody gave or one of a kind (`sign-in-kind`) that cannot be given. Absent for a node that met none. */
  readonly atProxy?: string
}

/** One tunnel, as a report states it: a name the build knows, a switch, a fixed word and counts, never a site, an address or a reason. */
export interface TunnelReading {
  /** The name of a tunnel a package of the build carries, `proxy` for the person's own address, or `installed` for any other. */
  readonly id: string
  readonly on: boolean
  /** One of `idle`, `connecting`, `ready`, `failing`, `off`, `missing`, `no-address`. */
  readonly state: string
  /** Connections it carries now. */
  readonly connections: number
  /** Connections in a row it did not carry, while it is failing; 0 otherwise. */
  readonly strikes: number
}

/** What the Web3 Score providers said of one integration: fixed words and numbers, never a name, a site, an address or an identifier. */
export interface IntegrationScoreReading {
  /** A built-in's row (`builtin:<name>`, the same in every build), or `installed`: a report names no site. */
  readonly row: string
  /** The row's integration type. */
  readonly type: string
  /** What the integration is filed under: `bundle`, `file`, `declaration` or `builtin`; `none` when nothing names it to a provider. */
  readonly filedBy: string
  /** `judged`, or why there is no verdict: `asking` (not answered yet), `no-score`, `no-answer`, `no-provider` or `no-identity`. */
  readonly outcome: string
  /** The place in the person's order of the provider whose verdict is shown, from 1; set when judged. */
  readonly lead?: number
  /** The level it judged. */
  readonly level?: number
  /** When the last answer came, UTC to the second. */
  readonly at?: string
}

/** The hosts integrations run in, as a report states them: kinds, sources and states, never a name, a site or an address. */
export interface IntegrationHostsReading {
  /** Each host the browser holds. `kind`: `page`, `worker` or `component`. `background`: it runs with no tab of its site open. `source`: `installed`, `on-the-fly` or `install-check`. `state`: `live` or `restarting` (its process is gone and starts again; it still counts). `route`: `own` for the host that takes the route its declaration has, else the kind of the tunnel an instance runs on. */
  readonly hosts: ReadonlyArray<{ readonly kind: string, readonly background: boolean, readonly source: string, readonly state: string, readonly route: string }>
  /** The last host put to sleep because the machine was short of memory; absent when none was. */
  readonly lastSlept?: HostSleepReading
  /** What the browser still owes the hosts when it retires what it kept for a site (a Delete, a clear): the hosts that have not heard a retirement and the retired spaces owed to them one by one, as counts. */
  readonly owes: ForgetOwedReading
  /** The programs integrations have asked to run since the browser started: each by the name its declaration gives, how many run now, and why the last refused start was refused. */
  readonly programs?: ReadonlyArray<{ readonly program: string, readonly running: number, readonly refused?: string }>
}

/** A host put to sleep for want of memory: its kind, the machine's free memory and the line it counts as short under, in MB, at that moment. */
export interface HostSleepReading {
  readonly kind: string
  readonly freeMb: number
  readonly lineMb: number
}

/** The pages the browser read for integrations, as a report states them: counts, fixed words, the websites read and who asked, never an address past the website or a word of a page. */
export interface WebFetchReading {
  /** The websites the person allowed, as a count, the entries a build cannot read, and the sites the person refused every website for in this run (a count, never which). */
  readonly answers: { readonly allowed: number, readonly unreadable: number, readonly blocked: boolean, readonly refusedAll: number }
  /** One entry for each integration and website, the most recent first: reads, how each ended (a fixed word) and the bytes taken. */
  readonly reads: ReadonlyArray<{ readonly caller: string, readonly origin: string, readonly reads: number, readonly outcomes: Readonly<Record<string, number>>, readonly bytes: number }>
  /** How many reads of the run each road carried (`server`, `proxied`, `unjudged`, `inside-proxy`, `pinned`), above zero only: counts, never a website, an address or a url. */
  readonly roads: Readonly<Record<string, number>>
}

/** One step of a load of a name, as a report tells it: how it ended and how long it took, never what it said. */
export interface LoadStepReading {
  /** Which part of the load: `route`, `name`, `content` or `page`. */
  readonly stage: string
  /** Who did it, when it is something every Orivon has built in (a resolver or a row of the load order); `installed` for anything a site added. */
  readonly by: string
  /** `running`, `done`, `failed`, `skipped` or `asking`. */
  readonly state: string
  readonly ms: number
}

/** One finished load of a name a protocol serves: the kind of name and how it went, never the name, the page or a line a step said. */
export interface LoadReading {
  /** The namespace of a protocol every Orivon has built in (`.eth`, `ipfs:`, `ipns:`, `bzz:`), or `installed`. */
  readonly namespace: string
  readonly outcome: 'loaded' | 'failed'
  /** How long the steps took in all, in milliseconds. */
  readonly ms: number
  readonly steps: readonly LoadStepReading[]
  /** What the page asked for after its document, as counts and never a path: files asked, served, failed and cancelled (their client closed the request before the body was sent whole, as a reload does; absent while none was), the bytes sent, and the milliseconds from the load's start when the last file ended. Absent when it asked for none. */
  readonly files?: { readonly asked: number, readonly served: number, readonly failed: number, readonly cancelled?: number, readonly bytes: number, readonly lastMs?: number }
  /** Milliseconds from the load's start to when the loading screen over it went away because the page's document was ready. Absent when the screen went for any other reason, or never showed. */
  readonly shownMs?: number
}

export interface ExtensionReading {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly enabled: boolean
}

/** The AI agent as a report states it: the Settings switch, the declaration id of the agent in use, whether a panel of it is open, and how its work last ended. Never what it was asked or answered. */
export interface AgentReading {
  readonly switchOn: boolean
  readonly inUse: string | null
  readonly panelOpen: boolean
  readonly lastEnd: { readonly by: 'stop' | 'switch-off', readonly calls: number, readonly secondsAgo: number } | null
  /** How the saves of an agent's files as a folder ended, since the browser started. */
  readonly exports?: { readonly saved: number, readonly cancelled: number, readonly refused: number, readonly failed: number }
  /** How the questions the browser asked the person about an agent's plans and calls ended: counts by section, never a call, an argument or a word the agent wrote. */
  readonly asks?: AgentAsksReading
  /** The mode each AI agent installed is in (Manual, Edit automatically, Plan or Auto), by the id its declaration gives it. */
  readonly modes?: readonly AgentModeReading[]
}

export interface DiagnosticsFacts {
  readonly commit: string
  readonly channel: Channel
  readonly versions: { readonly electron: string, readonly chromium: string, readonly node: string, readonly v8: string }
  readonly packaged: boolean
  readonly uptimeSec: number
  readonly system: {
    readonly platform: string
    readonly release: string
    readonly arch: string
    readonly cpus: number
    readonly cpuModel: string
    readonly memoryMb: number
    readonly freeMemoryMb: number
    readonly locale: string
    readonly session: string
    readonly desktop: string
    readonly ozone: string
  }
  /** `app.getGPUFeatureStatus()`. */
  readonly gpuStatus: unknown
  /** What the setting that gives an X11 session WebGPU did in this run. */
  readonly x11Vulkan: X11Reading
  /** Which graphics card was chosen on a Wayland session with an Intel and an NVIDIA one, and why. */
  readonly twoCards: HybridReading & { readonly revert: X11Reading['revert'] }
  /** The WebGPU question: the default and the number of sites allowed and blocked. */
  readonly webgpuSites: WebGpuSitesReading
  /** `app.getGPUInfo('basic')`, or undefined when it rejected. */
  readonly gpuInfo: unknown
  readonly displays: readonly DisplayReading[]
  readonly processes: readonly ProcessReading[]
  readonly browser: {
    readonly windows: number
    readonly tabs: number
    readonly privateSession: boolean
    /** How many tabs carry each tunnel choice: counts only. */
    readonly tunnels: { readonly tabs: Readonly<Record<string, number>> }
    /** How often Chromium's network service ended in this run, and how the latest hold ended: counts and one fixed word. The log ring forgets the lines of an early restart in a long run; this does not. */
    readonly networkService: RestartCounts
    /** How often the main process stopped answering for 1 s or more in this run, and the longest time: counts and milliseconds, so a report shows whether it stalled before a window ended. */
    readonly mainStalls: StallCounts
    /** Whether the system's proxy settings are copied into the sessions, and if not why: four fixed words, never an address, a URL or an exception. */
    readonly systemProxy: MirrorStatus
    /** Whether Orivon looks site addresses up itself behind the system's proxy: one of five states, the provider, whether Chromium's resolver is held, and how many connections each refusal word stopped; never a name, an address or a proxy. */
    readonly nameRelay: NameRelayStatus
    /** The top-level domains on each path of the name router, and how many hosts hold a decision: sets and a count, never a host. */
    readonly nameRouter: NameRouterReading
    /** Whether the tunnel profiles' cookies are kept in step with normal browsing, and how many cookies that wrote, removed and failed to write: counts and one word, never a cookie or a site. */
    readonly signIns: CookieMirrorStatus
    readonly extensions: readonly ExtensionReading[]
    readonly appSockets: readonly AppSocketReading[]
    readonly metered: readonly MeteredReading[]
    readonly budgetChanges: readonly BudgetChangeReading[]
    /** What became of the question a site's spent daily limit puts to the person: counts for each fixed ending, never a site, a code or a number. */
    readonly siteLimits: SiteLimitCounts
    /** How the calls of a "confirm each call" group ended, by the standard's code and group (the ones asked about most): counts for each of four fixed words, never a site, an address or an answer's sheet. */
    readonly confirmCalls: readonly ConfirmCallCounts[]
    readonly aiAgent: AgentReading
    /** The TLS listeners apps hold: port, scope, the certificate's subject and expiry, and the failed handshakes (`tlsListenerReadings`). */
    readonly tlsListeners: readonly TlsListenerReading[]
    readonly settings: Readonly<Record<string, string | boolean | number>>
    /** What the automatic update is doing: one of five fixed words, never a version or an address. */
    readonly update: AutoState['kind']
    /** What became of the requests whose declared calls the wallet told a Crypto in this run: counts only, never a name, an address, a site or a transaction. */
    readonly nameChanges: DeclaredCalls
    /** Whether signed name changes were seen on chain: counts of fixed words, never a name, an address or a resolver. */
    readonly nameJudgements: NameJudgements
    /** How the lookups of a name ended in this run: counts only, never a name, a record or a gateway. */
    readonly nameLookups: NameLookups
    /** How the wallet's send form did in this run: lookups, typed addresses and rechecks by how each ended, counts only, never a name, an account or an answerer. */
    readonly walletSends: SendCounts
    /** Where the one-time rewrite of the stored pins to the current form stands (`pin-format-hook.ts`): a state, tries, a closed word for why a try did not finish, and two counts of files. */
    readonly pinFormat: PinFormatReading
    /** What sites did through `LanguageModel` in this run: sessions made and prompts by how they ended, counts only, never a site, a model or content. */
    readonly promptApi: PromptApiReading
    /** For how many link schemes served by an installed integration the computer opens Orivon with their links, however it came to: a count, never which scheme or program. */
    readonly systemSchemeApps: number
    /** How many installed apps' pins follow the latest version their address's source found and how many are fixed to the content's own hash: two counts, never which app, address or content id. */
    readonly installedPins: PinCounts
    /** Which DNS the sessions' lookups ask now (`privacy/secure-dns-fallback.ts`): one of `DNS_ANSWERING`, never a server or a name. */
    readonly secureDnsAnswering: string
    /** Since when the answer has come from there and how often Quad9 failed to answer meanwhile; null while nothing watches it. */
    readonly secureDnsSince: { readonly forSeconds: number, readonly failedTries: number } | null
    /** Certificate roots this computer's store adds to Orivon's list; null while they were not read. */
    readonly extraRoots: number | null
  }
  readonly networks: readonly NetworkReading[]
  /** Where each tunnel stood when the report was made. */
  readonly tunnels: readonly TunnelReading[]
  readonly integrationScores: readonly IntegrationScoreReading[]
  readonly integrationHosts: IntegrationHostsReading
  readonly webFetch: WebFetchReading
  /** The sections the packages that ship with the browser add under their own names, as they stood when the report was made (`package-sections.ts`). */
  readonly packages: Readonly<Record<string, ReportSection>>
  /** What integrations said of themselves (`integration-reports.ts`): each under its name. */
  readonly integrationReports: readonly IntegrationReport[]
  readonly loads: readonly LoadReading[]
  readonly crashes: readonly CrashRecord[]
  /** The failures noted in this run, newest first. */
  readonly problems: readonly ProblemNote[]
  /** How long this run's start took, step by step (`startup/startup-marks.ts`). */
  readonly startup: StartupRecord
}

export interface Diagnostics {
  readonly app: { readonly commit: string, readonly channel: Channel, readonly electron: string, readonly chromium: string, readonly node: string, readonly v8: string, readonly packaged: boolean, readonly uptimeSec: number }
  readonly system: DiagnosticsFacts['system']
  readonly gpu: {
    readonly features: Readonly<Record<string, string>>
    readonly devices: ReadonlyArray<{ readonly vendorId: number, readonly deviceId: number, readonly driverVersion: string, readonly active: boolean }>
    /** Whether WebGPU works and why not: main cannot ask for an adapter, so a working computer reads `unknown` unless the page that asked for the report got one. */
    readonly webgpu: { readonly state: WebGpuStateName, readonly reason: WebGpuReason }
    /** The X11 setting for WebGPU: whether this run drew through Vulkan because it was on at the start, and the last time Orivon turned it off by itself (a fixed word for why). */
    readonly x11Vulkan: X11Reading
    /** Which card's Vulkan driver the graphics process was given on a Wayland session with an Intel and an NVIDIA card, why (fixed words), and whether it was. */
    readonly twoCards: DiagnosticsFacts['twoCards']
    /** The question a website is asked before it gets WebGPU: what it defaults to, and how many sites are allowed and blocked (numbers, never which). */
    readonly webgpuSites: WebGpuSitesReading
  }
  readonly displays: ReadonlyArray<{ readonly width: number, readonly height: number, readonly scale: number }>
  readonly processes: ReadonlyArray<{ readonly type: string, readonly count: number, readonly memoryMb: number }>
  readonly browser: DiagnosticsFacts['browser']
  /** Where each node Orivon runs stood when the report was made: the word on its card, how the card counts, and whether it is switched on. */
  readonly networks: readonly NetworkReading[]
  /** Where each tunnel stood when the report was made: its switch, its state, what it carries and how often it failed. */
  readonly tunnels: readonly TunnelReading[]
  /** What the Web3 Score providers said of each integration when the report was made, and why there is no verdict where there is none; no name, site or identifier. */
  readonly integrationScores: readonly IntegrationScoreReading[]
  /** The hosts integrations run in when the report was made: each one's kind, pool and cost in MB against its pool's budget, and the last start refused and host put to sleep for room. */
  readonly integrationHosts: IntegrationHostsReading
  /** The pages read for integrations: which websites, by whom, how each read ended and how many bytes. */
  readonly webFetch: WebFetchReading
  /** What each package that adds a section says of itself, by package name in order: counts, switches and fixed words, never an address, a name or a site's data. Absent for a package that has none or whose section could not be read. */
  readonly packages: Readonly<Record<string, ReportSection>>
  readonly integrationReports: readonly IntegrationReport[]
  /** The last loads of a name that ended, newest first: the kind of name, the outcome and how long each step took, with no name, page or line a step said. */
  readonly loads: readonly LoadReading[]
  /** The marks of this run's start, in milliseconds since the process was created, and how long each subsystem's start-up hook took: names and numbers only. */
  readonly startup: StartupRecord
  readonly recentCrashes: ReadonlyArray<{ readonly kind: CrashKind, readonly at: string, readonly process: string, readonly reason: string, readonly exitCode: number | null }>
  /** What Orivon noticed go wrong in this run and showed the person, in the words it showed, with a short reason code. */
  readonly problems: readonly ProblemNote[]
  /** The problem the report is about, when the person chose one: also in `problems`. A report never drops it to fit. */
  readonly problem?: ProblemNote
}

/** The words `browser.secureDnsAnswering` may hold; any other is stated as `other`. */
const DNS_ANSWERING: readonly string[] = ['quad9', 'cloudflare', 'automatic', 'system', 'system-quad9-silent', 'system-translated-network', 'unknown']

/** How many local crash records a report lists. */
export const RECENT_CRASHES = 10

/** The earlier version's switches of the light clients: nothing writes them now (the package's row is the live switch, and the report's `networks` block states it), so each reads its default, or the switch as it stood when the carry read it. The `Carried` flags beside them stay stated. */
const EARLIER_LIGHT_CLIENT_SWITCHES: readonly SettingKey[] = ['web3.lightClient', 'web3.nodeLightClient']

/** The settings a report states, as values only: a switch, one of a fixed list of choices or a number within fixed bounds, never an address, a path or text a person typed. `web3.*` joins whichever of its settings is a switch or a choice, but not a choice of servers (`web3.<chain>Servers`): the package that runs a light client takes the choice over and the browser resets its copy, so after the carry the copy reads Orivon's servers whatever the person chose, and the package states the choice it runs in its own section; and not the earlier version's two switches of the light clients, which nothing writes now, so the package's section states whether its light client has started and the `networks` block whether its row is on. */
export const REPORTED_SETTINGS: readonly SettingKey[] = [
  'appearance.theme', 'appearance.newTabBackground', 'appearance.newTabBrightness', 'privacy.cookies', 'privacy.globalPrivacyControl', 'privacy.doNotTrack', 'privacy.httpsOnly', 'privacy.secureDns', 'privacy.resolveBehindProxy',
  'performance.memorySaver', 'performance.energySaver', 'graphics.webgpuOnX11', 'startup.mode', 'spellcheck.enabled', 'developer.tools', 'developer.unpackedIntegrations', 'extensions.developerMode', 'updates.check', 'updates.install', 'updates.github', 'consent.softenForLevel4', 'wallet.connectAtLevel4',
  'network.route.kind', 'network.tunnel.everywhere',
  ...(Object.keys(SETTINGS) as SettingKey[]).filter((key) => key.startsWith('web3.') && (SETTINGS[key].kind === 'bool' || SETTINGS[key].kind === 'enum') && !key.endsWith('Servers') && !EARLIER_LIGHT_CLIENT_SWITCHES.includes(key))
]

export function reportedSettings (get: (key: SettingKey) => unknown): Record<string, string | boolean | number> {
  const values: Record<string, string | boolean | number> = {}
  for (const key of REPORTED_SETTINGS) {
    const value = get(key)
    // The default tunnel is a key, which can say which site a tunnel came from; a report has a word for it.
    if (key === 'network.route.kind' && typeof value === 'string') values[key] = tunnelWord(value)
    else if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && SETTINGS[key].kind === 'int')) values[key] = value
  }
  return values
}

function groupProcesses (readings: readonly ProcessReading[]): Diagnostics['processes'] {
  const groups = new Map<string, { count: number, kb: number }>()
  for (const reading of readings) {
    const group = groups.get(reading.type) ?? { count: 0, kb: 0 }
    groups.set(reading.type, { count: group.count + 1, kb: group.kb + reading.memoryKb })
  }
  return [...groups].map(([type, { count, kb }]) => ({ type, count, memoryMb: Math.round(kb / 1024) }))
}

/** The counts above zero: a reason or an outcome that never happened is absent, as a function the node never called is in `chainCalls`. */
const seen = (counts: Readonly<Record<string, number>>): Record<string, number> => Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 0))

/** The hosts by the fields a report promises: a host that wears a name, a site or an address in a wider reading is stated without it. */
function integrationHostsStated (reading: IntegrationHostsReading): IntegrationHostsReading {
  const { lastSlept } = reading
  return {
    hosts: reading.hosts.map(({ kind, background, source, state, route }) => ({ kind, background, source, state, route: tunnelWord(route) })),
    ...(lastSlept === undefined ? {} : { lastSlept: { kind: lastSlept.kind, freeMb: lastSlept.freeMb, lineMb: lastSlept.lineMb } }),
    owes: forgetOwedStated(reading.owes),
    ...(reading.programs === undefined || reading.programs.length === 0 ? {} : { programs: reading.programs.map(({ program, running, refused }) => ({ program, running, ...(refused === undefined ? {} : { refused }) })) })
  }
}

export function buildDiagnostics (facts: DiagnosticsFacts, adapter?: AdapterReading): Diagnostics {
  const features = gpuFeaturesOf(facts.gpuStatus)
  const devices = gpuDevicesOf(facts.gpuInfo)
  const { platform, session, ozone } = facts.system
  const { x11Vulkan } = facts
  const webgpu = webGpuState({ platform, session, ozone, features, devices, adapter, x11Vulkan: x11VulkanReadingOf(x11Vulkan), webgpuDefaultBlocks: facts.webgpuSites.default === 'block' })
  return {
    app: { commit: facts.commit, channel: facts.channel, ...facts.versions, packaged: facts.packaged, uptimeSec: Math.round(facts.uptimeSec) },
    system: facts.system,
    gpu: {
      features,
      devices: (devices ?? []).map(({ vendorId, deviceId, driverVersion, active }) => ({ vendorId: vendorId ?? 0, deviceId: deviceId ?? 0, driverVersion, active })),
      webgpu: { state: webgpu.state, reason: webgpu.reason },
      x11Vulkan,
      twoCards: facts.twoCards,
      webgpuSites: facts.webgpuSites
    },
    displays: facts.displays.map((display) => ({ width: display.width, height: display.height, scale: display.scaleFactor })),
    processes: groupProcesses(facts.processes),
    browser: { ...facts.browser, secureDnsAnswering: DNS_ANSWERING.includes(facts.browser.secureDnsAnswering) ? facts.browser.secureDnsAnswering : 'other', aiAgent: agentSummary(facts.browser.aiAgent), nameChanges: declaredCallsStated(facts.browser.nameChanges), nameJudgements: nameJudgementsStated(facts.browser.nameJudgements), nameLookups: nameLookupsStated(facts.browser.nameLookups), nameRouter: nameRouterStated(facts.browser.nameRouter), siteLimits: siteLimitStated(facts.browser.siteLimits), confirmCalls: confirmCallsStated(facts.browser.confirmCalls), walletSends: sendsStated(facts.browser.walletSends), pinFormat: pinFormatStated(facts.browser.pinFormat), systemSchemeApps: schemeAppsStated(facts.browser.systemSchemeApps), installedPins: pinCountsStated(facts.browser.installedPins) },
    networks: facts.networks.map(({ id, status, tone, on, atProxy }) => ({ id, status, tone, on, ...(atProxy === undefined ? {} : { atProxy }) })),
    tunnels: facts.tunnels.map(({ id, on, state, connections, strikes }) => ({ id, on, state, connections, strikes })),
    integrationScores: facts.integrationScores.map(({ row, type, filedBy, outcome, lead, level, at }) => ({ row, type, filedBy, outcome, ...(lead === undefined ? {} : { lead }), ...(level === undefined ? {} : { level }), ...(at === undefined ? {} : { at }) })),
    integrationHosts: integrationHostsStated(facts.integrationHosts),
    webFetch: { answers: { ...facts.webFetch.answers }, reads: facts.webFetch.reads.map(({ caller, origin, reads, outcomes, bytes }) => ({ caller, origin, reads, outcomes: { ...outcomes }, bytes })), roads: seen(facts.webFetch.roads) },
    packages: statedSections(facts.packages),
    integrationReports: facts.integrationReports.map(({ name, facts: stated }) => ({ name, facts: { ...stated } })),
    loads: facts.loads.map(({ namespace, outcome, ms, steps, files, shownMs }) => ({ namespace, outcome, ms, steps: steps.map(({ stage, by, state, ms: took }) => ({ stage, by, state, ms: took })), ...(files === undefined ? {} : { files: { asked: files.asked, served: files.served, failed: files.failed, ...(files.cancelled === undefined ? {} : { cancelled: files.cancelled }), bytes: files.bytes, ...(files.lastMs === undefined ? {} : { lastMs: files.lastMs }) } }), ...(shownMs === undefined ? {} : { shownMs }) })),
    startup: facts.startup,
    recentCrashes: newest(facts.crashes, RECENT_CRASHES).map(({ kind, at, process, reason, exitCode }) => ({ kind, at, process, reason, exitCode })),
    problems: facts.problems
  }
}
