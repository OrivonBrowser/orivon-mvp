// The `diagnostics` block of a report: what this computer and this build are, shaped from facts main has already
// read. Every field is a plain number, a flag, or a short name; there is no address, path or free text in it, except the
// words Orivon itself showed for a failure it noted (problem-notes.ts) and the status word of each node it runs, and the
// notice lists the groups (docs/privacy/notice.md, "Bug reports you send"). Pure, so the shape is tested.
import type { X11Reading } from '../graphics/x11-vulkan.js'
import type { AgentModelCall } from './agent-model-calls.js'
import { agentSummary } from './agent-summary.js'
import type { AgentAsksReading } from './agent-summary.js'
import { SETTINGS } from '../settings/schema.js'
import type { SettingKey } from '../settings/schema.js'
import type { BuiltInAgentReading } from './builtin-agent-reading.js'
import type { RestartCounts } from '../sessions/network-service-restart.js'
import type { CookieMirrorStatus } from '../route/cookie-mirror/mirror-status.js'
import type { MirrorStatus } from '../route/proxy-mirror/mirror-status.js'
import type { NameRelayStatus } from '../route/name-relay/relay-status.js'
import { newest } from './crash-records.js'
import type { CrashKind, CrashRecord } from './crash-records.js'
import { logReadsStated } from './light-client-facts.js'
import type { LogReads, OwnServers } from './light-client-facts.js'
import { nameChangesStated, nameJudgementsStated } from './name-change-hook.js'
import type { NameChanges, NameJudgements } from './name-change-hook.js'
import { nameLookupsStated } from './name-lookup-hook.js'
import { nameRouterStated } from './name-router-hook.js'
import type { NameRouterReading } from './name-router-hook.js'
import type { NameLookups } from './name-lookup-hook.js'
import { sendsStated } from './send-lookup-hook.js'
import type { SendCounts } from './send-lookup-hook.js'
import type { ProblemNote } from './problem-notes.js'
import { gpuDevicesOf, gpuFeaturesOf } from './gpu-reading.js'
import type { AppSocketReading, BudgetChangeReading, MeteredReading } from './metered-readings.js'
import { publishingStated, publishScanStated, swarmPublishingStated } from './publishing-stated.js'
import type { KeepingReading, PinningReading, ReachReading, SwarmPublishingReading } from './publishing-stated.js'
import type { PromptApiReading } from './prompt-api-hook.js'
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
  /** Electron's `workingSetSize`, in kilobytes. */
  readonly workingSetKb: number
}

export interface DisplayReading {
  readonly width: number
  readonly height: number
  readonly scaleFactor: number
}

/** One node Orivon runs, as the Available networks popup shows it: words and a flag, never an address or a message. */
export interface NetworkReading {
  /** Which node: `light-client`, `ipfs`, `swarm`, `nym` or `gnosis`. */
  readonly id: string
  /** The status word on its card: `Running`, `Starting`, `Syncing`, `Asleep`, `Off` or `Not running`. */
  readonly status: string
  /** How the card counts: `ok`, `busy`, `bad` or `idle`. */
  readonly tone: string
  /** The person's switch for it. */
  readonly on: boolean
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

/** What the scans before publishing did in this run, as a report states it: counts and fixed words only, never a path, a content id or a match. */
export interface PublishScanReading {
  readonly scans: number
  readonly files: number
  readonly bytes: number
  /** Scans that found nothing a person must answer for. */
  readonly clean: number
  /** Scans that found a blocking finding, so a sheet was shown. */
  readonly blocked: number
  /** Scans a bound cut short, or that could not read a file. */
  readonly incomplete: number
  /** Asked to scan and could not, by fixed reason. */
  readonly notScanned: Readonly<Record<string, number>>
  /** Findings by kind. */
  readonly findings: Readonly<Record<string, number>>
  /** The sheet's answers by fixed word, and answers kept from before. */
  readonly answers: Readonly<Record<string, number>>
}

/** What announcing and naming did in this run, as a report states it: counts and fixed words only, never a content id, a key, a name or the relay's address. */
export interface PublishingReading {
  /** Whether the person has set a relay the node publishes through. */
  readonly relaySet: boolean
  /** Whether visitors can open the sites and, when not, why: the port switch, what the router did, and the last reading. */
  readonly reach: ReachReading
  /** Announces by how each ended: the verdict of the check, the person's Not now, or the way it failed. */
  readonly announces: Readonly<Record<string, number>>
  readonly withdrawals: Readonly<Record<string, number>>
  readonly keys: Readonly<Record<string, number>>
  readonly names: Readonly<Record<string, number>>
  readonly lists: Readonly<Record<string, number>>
  /** The verdicts of the check before publishing by kind, for the calls that reached it. */
  readonly verdicts: Readonly<Record<string, number>>
  /** What the person answered to the sheet that asks for their yes, and the yes kept from before. */
  readonly sheet: Readonly<Record<string, number>>
  /** Whether published sites are kept reachable and how the node's keys are kept: fixed words and counts. */
  readonly keeping: KeepingReading
  /** What a Delete did to the announces and lasting addresses of a site, by fixed word (`DELETE_WORDS` in `publishing-stated.ts`): counts only, never a key, a content id, a label or a name. */
  readonly delete: Readonly<Record<string, number>>
  readonly pinning: PinningReading
}

/** One model connection, as a report states it: kinds, counts and fixed words, never a name, an address, a key or what was asked. */
export interface ModelReading {
  /** The kind of service it speaks to, such as `openai-compatible`. */
  readonly kind: string
  /** How the person pays for its answers: `subscription`, `per-request` or `none`. */
  readonly billing: string
  /** Whether it is a server of this computer or a home network. */
  readonly local: boolean
  /** How many models the service listed for it. */
  readonly models: number
  /** `connected`, `needs-sign-in`, `usage-limit` or `failing`. */
  readonly state: string
  /** The kind of failure behind a state that is not `connected` (a fixed word), or an empty string. */
  readonly reason: string
  /** Calls kept in the call record, by how each ended (a fixed word), and the tokens they used; `siteCalls` counts only the calls sites made, never which site or what was asked. */
  readonly calls: number
  readonly outcomes: Readonly<Record<string, number>>
  readonly siteCalls?: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
  /** For a connection that signs in: `signed-in`, `signed-out` or `unknown` (not read yet). Absent for one that holds a key. */
  readonly signIn?: string
  /** Its place among every row that answers `LLM_0_1`, from 1 (a call asks the first that is on): why another connection answers instead. */
  readonly position?: number
  /** Whether its row among the integrations is on: a row that is off is never asked. */
  readonly on?: boolean
  /** For a connection that holds a key or a sign-in: `kept` when it outlives this run, `this-run` when no system keyring keeps it, so it is asked for again after a restart. */
  readonly keys?: string
  /** What a connection to a program on this computer adds: where the program was found (a kind of place, never a path), its version, how its login read, and the sessions it holds. */
  readonly program?: ProgramReading
  /** For a connection whose models are given their own signed thinking back: how many calls carried it and what is kept. Absent for any other. */
  readonly thinking?: ThinkingReading
}

/** What a connection gives back of the thinking its models signed, in counts: never a word of it, a signature, a hash or the key of a conversation. */
export interface ThinkingReading {
  /** For each way a call ended (the keys of `outcomes`): the calls that gave thinking back and the turns they gave in all, zero for both where none did. */
  readonly given: Readonly<Record<string, { readonly calls: number, readonly turns: number }>>
  /** The conversations, turns and bytes kept for the connection now. */
  readonly held: { readonly conversations: number, readonly turns: number, readonly bytes: number }
}

/** A reading of the thinking given back, restated field by field so a reader that knows more cannot put it in a report. */
function thinkingStated ({ given, held }: ThinkingReading): ThinkingReading {
  return {
    given: Object.fromEntries(Object.entries(given).map(([outcome, { calls, turns }]) => [outcome, { calls, turns }])),
    held: { conversations: held.conversations, turns: held.turns, bytes: held.bytes }
  }
}

/** The state of the program behind a connection that runs one, in fixed words and counts. */
export interface ProgramReading {
  readonly pathKind: string
  readonly version: string
  readonly login: string
  readonly plan: string
  readonly sessions: number
  /** Requests the program's own tool bridge turned away, by the reason (a fixed word). */
  readonly bridgeRefused: Readonly<Record<string, number>>
  /** Sessions that were not started or were ended at their first event, by the reason (a fixed word): a program that is not the person's, one that lists commands, a login that changed. */
  readonly sessionsRefused: Readonly<Record<string, number>>
}

/**
 * How many requests each hosted road refused for where its server is, by reason (fixed words) and above zero only: `models` (a model provider), `sign-in` (the
 * service a plan signs in to) and `pinning` (the pinning service and its gateway). Counts, never a name, an address or what was sent.
 */
export interface HostedRoadsReading {
  readonly models: Readonly<Record<string, number>>
  readonly 'sign-in': Readonly<Record<string, number>>
  readonly pinning: Readonly<Record<string, number>>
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

/** The Swarm node's chain and key, as a report states them: fixed words and counts, never an address, a key or a password. */
export interface SwarmNodeReading {
  /** Whether the node is configured with a chain, which turns on its light mode (a wallet, stamps). */
  readonly chainConfigured: boolean
  /** Where its key stands: `kept` (sealed by the system's secret store), `session` (this run only: nothing could seal it) or `unused` (no start has asked yet). */
  readonly key: 'kept' | 'session' | 'unused'
  /** Whether a key an earlier version left in plain hex is still kept unprotected on this computer: a start with no secret store leaves it, and the first start with one seals it. */
  readonly plainLeft: boolean
  /** Its calls for the chain in this run, by function and by how each ended (`ok` or a failure's code). */
  readonly chainCalls: Readonly<Record<string, Readonly<Record<string, number>>>>
  /** The transactions the node tried to broadcast in this run: how many passed the gate, and how many it refused for each fixed reason. Never a transaction, an address or an amount. */
  readonly broadcasts: { readonly allowed: number, readonly refused: Readonly<Record<string, number>> }
  /** The purchases of storage in this run by how each ended (fixed words), and the state, in fixed words, of the best batch the node lists. Never an amount, a batch or an address. */
  readonly storage: { readonly purchases: Readonly<Record<string, number>>, readonly batch: string }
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
  /** What the page asked for after its document, as counts and never a path: files asked, served and failed, the bytes sent, and the milliseconds from the load's start when the last file ended. Absent when it asked for none. */
  readonly files?: { readonly asked: number, readonly served: number, readonly failed: number, readonly bytes: number, readonly lastMs?: number }
  /** Milliseconds from the load's start to when the loading screen over it went away because the page's document was ready. Absent when the screen went for any other reason, or never showed. */
  readonly shownMs?: number
}

export interface ExtensionReading {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly enabled: boolean
}

export type AgentType = 'built-in' | 'installed'

/** The AI agent as a report states it: the Settings switch, the declaration id of the agent in use, whether a panel of it is open, and how its work last ended. Never what it was asked or answered. */
export interface AgentReading {
  readonly switchOn: boolean
  readonly inUse: string | null
  /** Whether the agent in use is the one that comes with the browser or one the person installed; absent while none is in use. */
  readonly type?: AgentType
  readonly panelOpen: boolean
  readonly lastEnd: { readonly by: 'stop' | 'switch-off', readonly calls: number, readonly secondsAgo: number } | null
  /** The model calls the agents made, by the kind of connection, the model and how each ended, with their tokens: counts only. */
  readonly modelCalls?: readonly AgentModelCall[]
  readonly builtIn?: BuiltInAgentReading
  /** How the questions the browser asked the person about an agent's plans and calls ended: counts by section, never a call, an argument or a word the agent wrote. */
  readonly asks?: AgentAsksReading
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
    readonly tunnels: { readonly tabs: { readonly nym: number, readonly socks5: number, readonly direct: number, readonly integration: number } }
    /** How often Chromium's network service ended in this run, and how the latest hold ended: counts and one fixed word. The log ring forgets the lines of an early restart in a long run; this does not. */
    readonly networkService: RestartCounts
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
    readonly aiAgent: AgentReading
    readonly settings: Readonly<Record<string, string | boolean | number>>
    /** How many of the servers each light client asks the person named in Settings: counts only, never an address. */
    readonly ownServers: OwnServers
    /** How the reads of logs over a range of blocks ended in this run, by chain: counts only, never an address, a topic or a range. */
    readonly logReads: LogReads
    /** How the changes of where a name points ended in this run: counts only, never a name, an address, a value or a transaction. */
    readonly nameChanges: NameChanges
    /** What the judgement of a name found when a change was asked: counts of fixed words, never a name, an address or a resolver. */
    readonly nameJudgements: NameJudgements
    /** How the lookups of a name ended in this run: counts only, never a name, a record or a gateway. */
    readonly nameLookups: NameLookups
    /** How the wallet's send form did in this run: lookups, typed addresses and rechecks by how each ended, counts only, never a name, an account or an answerer. */
    readonly walletSends: SendCounts
    /** What sites did through `LanguageModel` in this run: sessions made and prompts by how they ended, counts only, never a site, a model or content. */
    readonly promptApi: PromptApiReading
  }
  readonly networks: readonly NetworkReading[]
  readonly integrationScores: readonly IntegrationScoreReading[]
  readonly models: readonly ModelReading[]
  readonly webFetch: WebFetchReading
  readonly hostedRoads: HostedRoadsReading
  readonly publishScan: PublishScanReading
  readonly publishing: PublishingReading
  /** What publishing to Swarm did, as counts. */
  readonly swarmPublishing: SwarmPublishingReading
  readonly swarmNode: SwarmNodeReading
  readonly loads: readonly LoadReading[]
  readonly crashes: readonly CrashRecord[]
  /** The failures noted in this run, newest first. */
  readonly problems: readonly ProblemNote[]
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
    /** The question a website is asked before it gets WebGPU: what it defaults to, and how many sites are allowed and blocked (numbers, never which). */
    readonly webgpuSites: WebGpuSitesReading
  }
  readonly displays: ReadonlyArray<{ readonly width: number, readonly height: number, readonly scale: number }>
  readonly processes: ReadonlyArray<{ readonly type: string, readonly count: number, readonly memoryMb: number }>
  readonly browser: DiagnosticsFacts['browser']
  /** Where each node Orivon runs stood when the report was made: the word on its card, how the card counts, and whether it is switched on. */
  readonly networks: readonly NetworkReading[]
  /** What the Web3 Score providers said of each integration when the report was made, and why there is no verdict where there is none; no name, site or identifier. */
  readonly integrationScores: readonly IntegrationScoreReading[]
  /** Where each model connection stood when the report was made, and how its calls ended. */
  readonly models: readonly ModelReading[]
  /** The pages read for integrations: which websites, by whom, how each read ended and how many bytes. */
  readonly webFetch: WebFetchReading
  /** The requests to a hosted service that were refused for where its server is, by road and reason. */
  readonly hostedRoads: HostedRoadsReading
  /** What the scans before publishing found and what the person answered, as counts. */
  readonly publishScan: PublishScanReading
  /** What announcing and naming sites did, as counts. */
  readonly publishing: PublishingReading
  /** What publishing to Swarm did, as counts. */
  readonly swarmPublishing: SwarmPublishingReading
  /** The Swarm node's chain and key when the report was made. */
  readonly swarmNode: SwarmNodeReading
  /** The last loads of a name that ended, newest first: the kind of name, the outcome and how long each step took, with no name, page or line a step said. */
  readonly loads: readonly LoadReading[]
  readonly recentCrashes: ReadonlyArray<{ readonly kind: CrashKind, readonly at: string, readonly process: string, readonly reason: string, readonly exitCode: number | null }>
  /** What Orivon noticed go wrong in this run and showed the person, in the words it showed, with a short reason code. */
  readonly problems: readonly ProblemNote[]
  /** The problem the report is about, when the person chose one: also in `problems`. A report never drops it to fit. */
  readonly problem?: ProblemNote
}

/** How many local crash records a report lists. */
export const RECENT_CRASHES = 10

export { reportedOwnServers } from './light-client-facts.js'
export type { LogReadOutcomes, LogReads, OwnServerCount, OwnServers } from './light-client-facts.js'

/** The settings a report states, as values only: a switch, one of a fixed list of choices or a number within fixed bounds, never an address, a path or text a person typed. `web3.*` joins whichever of its settings is a switch or a choice. */
export const REPORTED_SETTINGS: readonly SettingKey[] = [
  'appearance.theme', 'appearance.newTabBackground', 'appearance.newTabBrightness', 'privacy.cookies', 'privacy.globalPrivacyControl', 'privacy.doNotTrack', 'privacy.httpsOnly', 'privacy.secureDns', 'privacy.resolveBehindProxy',
  'performance.memorySaver', 'performance.energySaver', 'graphics.webgpuOnX11', 'startup.mode', 'spellcheck.enabled', 'developer.tools', 'extensions.developerMode', 'updates.check', 'consent.softenForLevel4', 'wallet.connectAtLevel4', 'models.fallbackToPerRequest',
  'network.route.kind', 'network.nym.enabled', 'network.tunnel.everywhere',
  ...(Object.keys(SETTINGS) as SettingKey[]).filter((key) => key.startsWith('web3.') && (SETTINGS[key].kind === 'bool' || SETTINGS[key].kind === 'enum'))
]

export function reportedSettings (get: (key: SettingKey) => unknown): Record<string, string | boolean | number> {
  const values: Record<string, string | boolean | number> = {}
  for (const key of REPORTED_SETTINGS) {
    const value = get(key)
    if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && SETTINGS[key].kind === 'int')) values[key] = value
  }
  return values
}

function groupProcesses (readings: readonly ProcessReading[]): Diagnostics['processes'] {
  const groups = new Map<string, { count: number, kb: number }>()
  for (const reading of readings) {
    const group = groups.get(reading.type) ?? { count: 0, kb: 0 }
    groups.set(reading.type, { count: group.count + 1, kb: group.kb + reading.workingSetKb })
  }
  return [...groups].map(([type, { count, kb }]) => ({ type, count, memoryMb: Math.round(kb / 1024) }))
}

/** The counts above zero: a reason or an outcome that never happened is absent, as a function the node never called is in `chainCalls`. */
const seen = (counts: Readonly<Record<string, number>>): Record<string, number> => Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 0))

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
      webgpuSites: facts.webgpuSites
    },
    displays: facts.displays.map((display) => ({ width: display.width, height: display.height, scale: display.scaleFactor })),
    processes: groupProcesses(facts.processes),
    browser: { ...facts.browser, aiAgent: agentSummary(facts.browser.aiAgent), logReads: { ethereum: logReadsStated(facts.browser.logReads.ethereum), gnosis: logReadsStated(facts.browser.logReads.gnosis) }, nameChanges: nameChangesStated(facts.browser.nameChanges), nameJudgements: nameJudgementsStated(facts.browser.nameJudgements), nameLookups: nameLookupsStated(facts.browser.nameLookups), nameRouter: nameRouterStated(facts.browser.nameRouter), walletSends: sendsStated(facts.browser.walletSends) },
    networks: facts.networks.map(({ id, status, tone, on }) => ({ id, status, tone, on })),
    integrationScores: facts.integrationScores.map(({ row, type, filedBy, outcome, lead, level, at }) => ({ row, type, filedBy, outcome, ...(lead === undefined ? {} : { lead }), ...(level === undefined ? {} : { level }), ...(at === undefined ? {} : { at }) })),
    models: facts.models.map(({ kind, billing, local, models, state, reason, calls, outcomes, siteCalls, inputTokens, outputTokens, signIn, position, on, keys, program, thinking }) => ({ kind, billing, local, models, state, reason, calls, outcomes: { ...outcomes }, ...(siteCalls === undefined ? {} : { siteCalls: { ...siteCalls } }), inputTokens, outputTokens, ...(thinking === undefined ? {} : { thinking: thinkingStated(thinking) }), ...(signIn === undefined ? {} : { signIn }), ...(position === undefined ? {} : { position }), ...(on === undefined ? {} : { on }), ...(keys === undefined ? {} : { keys }), ...(program === undefined ? {} : { program: { pathKind: program.pathKind, version: program.version, login: program.login, plan: program.plan, sessions: program.sessions, bridgeRefused: { ...program.bridgeRefused }, sessionsRefused: { ...program.sessionsRefused } } }) })),
    webFetch: { answers: { ...facts.webFetch.answers }, reads: facts.webFetch.reads.map(({ caller, origin, reads, outcomes, bytes }) => ({ caller, origin, reads, outcomes: { ...outcomes }, bytes })), roads: seen(facts.webFetch.roads) },
    hostedRoads: { models: seen(facts.hostedRoads.models), 'sign-in': seen(facts.hostedRoads['sign-in']), pinning: seen(facts.hostedRoads.pinning) },
    publishScan: publishScanStated(facts.publishScan),
    publishing: publishingStated(facts.publishing),
    swarmPublishing: swarmPublishingStated(facts.swarmPublishing),
    swarmNode: { chainConfigured: facts.swarmNode.chainConfigured, key: facts.swarmNode.key, plainLeft: facts.swarmNode.plainLeft, chainCalls: Object.fromEntries(Object.entries(facts.swarmNode.chainCalls).map(([fn, outcomes]) => [fn, { ...outcomes }])), broadcasts: { allowed: facts.swarmNode.broadcasts.allowed, refused: seen(facts.swarmNode.broadcasts.refused) }, storage: { purchases: seen(facts.swarmNode.storage.purchases), batch: facts.swarmNode.storage.batch } },
    loads: facts.loads.map(({ namespace, outcome, ms, steps, files, shownMs }) => ({ namespace, outcome, ms, steps: steps.map(({ stage, by, state, ms: took }) => ({ stage, by, state, ms: took })), ...(files === undefined ? {} : { files: { asked: files.asked, served: files.served, failed: files.failed, bytes: files.bytes, ...(files.lastMs === undefined ? {} : { lastMs: files.lastMs }) } }), ...(shownMs === undefined ? {} : { shownMs }) })),
    recentCrashes: newest(facts.crashes, RECENT_CRASHES).map(({ kind, at, process, reason, exitCode }) => ({ kind, at, process, reason, exitCode })),
    problems: facts.problems
  }
}
