// The `diagnostics` block of a report: what this computer and this build are, shaped from facts main has already
// read. Every field is a plain number, a flag, or a short name; there is no address, path or free text in it, except the
// words Orivon itself showed for a failure it noted (problem-notes.ts) and the status word of each node it runs, and the
// notice lists the groups (docs/privacy/notice.md, "Bug reports you send"). Pure, so the shape is tested.
import type { X11Reading } from '../graphics/x11-vulkan.js'
import { SETTINGS } from '../settings/schema.js'
import type { SettingKey } from '../settings/schema.js'
import { newest } from './crash-records.js'
import type { CrashKind, CrashRecord } from './crash-records.js'
import type { ProblemNote } from './problem-notes.js'
import { gpuDevicesOf, gpuFeaturesOf } from './gpu-reading.js'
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
  /** Calls kept in the call record, by how each ended (a fixed word), and the tokens they used. */
  readonly calls: number
  readonly outcomes: Readonly<Record<string, number>>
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
}

/** The pages the browser read for integrations, as a report states them: counts, fixed words, the websites read and who asked, never an address past the website or a word of a page. */
export interface WebFetchReading {
  /** The websites the person allowed, as a count, and the entries a build cannot read. */
  readonly answers: { readonly allowed: number, readonly unreadable: number, readonly blocked: boolean }
  /** One entry for each integration and website, the most recent first: reads, how each ended (a fixed word) and the bytes taken. */
  readonly reads: ReadonlyArray<{ readonly caller: string, readonly origin: string, readonly reads: number, readonly outcomes: Readonly<Record<string, number>>, readonly bytes: number }>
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
}

export interface ExtensionReading {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly enabled: boolean
}

/** What one installed app holds in the broker against what it may hold: numbers only, so a report names no app. */
export interface AppSocketReading {
  /** Sockets, listeners and accepted connections it has open; what its allowance counts. */
  readonly open: number
  /** Calls it has running or waiting, among them every connection attempt that has not answered. */
  readonly inFlight: number
  readonly allowance: number
}

/** The most apps a report lists: the ones holding the most. */
export const REPORTED_APPS = 8

/**
 * What one holder has spent of a metered group today against what it may: the standard's code and group and who holds the grant
 * as a kind, never an origin or an integration, and never what a call asked or answered.
 */
export interface MeteredReading {
  readonly kind: 'site' | 'integration' | 'extension'
  readonly code: string
  readonly group: string
  readonly used: number
  /** The daily budget, or null when the holder's grant of the group has gone. */
  readonly budget: number | null
  readonly refused: number
}

/** How many daily budgets the person set this run, by who holds the grant: a count, never which holder or what number. */
export interface BudgetChangeReading {
  readonly kind: 'site' | 'integration' | 'extension'
  readonly changes: number
}

/** The kinds that had a budget set, as counts: a kind nobody set one for says nothing. */
export function budgetChangeReadings (counts: readonly BudgetChangeReading[]): BudgetChangeReading[] {
  return counts.filter(({ changes }) => changes > 0).map(({ kind, changes }) => ({ kind, changes }))
}

/** The most metered groups a report lists: the ones refused most, then spent most. */
export const REPORTED_METERED = 8

/** The groups that counted a call or refused one today. A group nobody used says nothing about why another ran out. */
export function meteredReadings (readings: readonly MeteredReading[]): MeteredReading[] {
  return readings
    .filter(({ used, refused }) => used > 0 || refused > 0)
    .sort((a, b) => b.refused - a.refused || b.used - a.used)
    .slice(0, REPORTED_METERED)
    .map(({ kind, code, group, used, budget, refused }) => ({ kind, code, group, used, budget, refused }))
}

/** The apps that hold anything, the fullest first. An idle app says nothing about why another ran out. */
export function appSocketReadings (usages: readonly AppSocketReading[]): AppSocketReading[] {
  return usages
    .filter(({ open, inFlight }) => open > 0 || inFlight > 0)
    .sort((a, b) => b.open - a.open || b.inFlight - a.inFlight)
    .slice(0, REPORTED_APPS)
    .map(({ open, inFlight, allowance }) => ({ open, inFlight, allowance }))
}

/** The agent that comes with the browser: whether its files are the ones the build pinned, and how much it keeps (counts and bytes, never what is in them). */
export interface BuiltInAgentReading {
  /** `matched`: the files hash to the pinned bundle hash; `mismatch`: they do not, so the host refuses them; `absent`: the build carries none. */
  readonly bundle: 'matched' | 'mismatch' | 'absent'
  readonly bundleHash: string | null
  /** Conversations kept, or null while its session has not said (the agent has not run). */
  readonly conversations: number | null
  readonly storageBytes: number | null
}

/** The AI agent as a report states it: the Settings switch, the declaration id of the agent in use, whether a panel of it is open, and how its work last ended. Never what it was asked or answered. */
export interface AgentReading {
  readonly switchOn: boolean
  readonly inUse: string | null
  readonly panelOpen: boolean
  readonly lastEnd: { readonly by: 'stop' | 'switch-off', readonly calls: number, readonly secondsAgo: number } | null
  readonly builtIn?: BuiltInAgentReading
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
  }
  readonly networks: readonly NetworkReading[]
  readonly integrationScores: readonly IntegrationScoreReading[]
  readonly models: readonly ModelReading[]
  readonly webFetch: WebFetchReading
  readonly publishScan: PublishScanReading
  readonly publishing: PublishingReading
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
  /** What the scans before publishing found and what the person answered, as counts. */
  readonly publishScan: PublishScanReading
  /** What announcing and naming sites did, as counts. */
  readonly publishing: PublishingReading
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

/** How many addresses of their own the person named for one chain's light client, in each field. */
export interface OwnServerCount {
  readonly execution: number
  readonly beacon: number
}

export interface OwnServers {
  readonly ethereum: OwnServerCount
  readonly gnosis: OwnServerCount
}

/** How the reads of logs over a range of blocks ended on one chain: `split` were checked in several pieces, and the three `too` ones were refused in words that ask for a smaller range. */
export interface LogReadOutcomes {
  readonly answered: number
  readonly split: number
  readonly tooWide: number
  readonly tooSlow: number
  readonly tooLarge: number
  readonly failed: number
}

export interface LogReads {
  readonly ethereum: LogReadOutcomes
  readonly gnosis: LogReadOutcomes
}

const logReadsStated = ({ answered, split, tooWide, tooSlow, tooLarge, failed }: LogReadOutcomes): LogReadOutcomes => ({ answered, split, tooWide, tooSlow, tooLarge, failed })

const addressLines = (text: unknown): number => typeof text === 'string' ? text.split('\n').filter((line) => line.trim() !== '').length : 0

/** The person's own servers for one chain, as a light client asks them: none while Orivon's are chosen, whatever the address settings still hold. */
function ownServerCount (get: (key: SettingKey) => unknown, chain: 'eth' | 'gnosis'): OwnServerCount {
  if (get(`web3.${chain}Servers`) !== 'custom') return { execution: 0, beacon: 0 }
  return { execution: addressLines(get(`web3.${chain}Rpcs`)), beacon: addressLines(get(`web3.${chain}Beacon`)) }
}

export function reportedOwnServers (get: (key: SettingKey) => unknown): OwnServers {
  return { ethereum: ownServerCount(get, 'eth'), gnosis: ownServerCount(get, 'gnosis') }
}

/** The settings a report states, as values only: a switch, one of a fixed list of choices or a number within fixed bounds, never an address, a path or text a person typed. `web3.*` joins whichever of its settings is a switch or a choice. */
export const REPORTED_SETTINGS: readonly SettingKey[] = [
  'appearance.theme', 'appearance.newTabBackground', 'appearance.newTabBrightness', 'privacy.cookies', 'privacy.globalPrivacyControl', 'privacy.doNotTrack', 'privacy.httpsOnly', 'privacy.secureDns',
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

const counted = (record: Readonly<Record<string, number>>): Record<string, number> => Object.fromEntries(Object.entries(record).filter(([, count]) => Number.isFinite(count)))

/** The scan reading, restated field by field: a reader that knows more cannot put it in a report. */
function publishScanStated ({ scans, files, bytes, clean, blocked, incomplete, notScanned, findings, answers }: PublishScanReading): PublishScanReading {
  return { scans, files, bytes, clean, blocked, incomplete, notScanned: counted(notScanned), findings: counted(findings), answers: counted(answers) }
}

/** The publishing reading, restated field by field: a reader that knows more cannot put it in a report. */
function publishingStated ({ relaySet, announces, withdrawals, keys, names, lists, verdicts, sheet }: PublishingReading): PublishingReading {
  return { relaySet, announces: counted(announces), withdrawals: counted(withdrawals), keys: counted(keys), names: counted(names), lists: counted(lists), verdicts: counted(verdicts), sheet: counted(sheet) }
}

/** The agent's fields and no others, so a reader that knows more cannot put it in a report. */
function agentSummary (reading: AgentReading): AgentReading {
  const { switchOn, inUse, panelOpen, lastEnd, builtIn } = reading
  return {
    switchOn,
    inUse,
    panelOpen,
    lastEnd: lastEnd === null ? null : { by: lastEnd.by, calls: lastEnd.calls, secondsAgo: lastEnd.secondsAgo },
    ...(builtIn === undefined ? {} : { builtIn: { bundle: builtIn.bundle, bundleHash: builtIn.bundleHash, conversations: builtIn.conversations, storageBytes: builtIn.storageBytes } })
  }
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
    browser: { ...facts.browser, aiAgent: agentSummary(facts.browser.aiAgent), logReads: { ethereum: logReadsStated(facts.browser.logReads.ethereum), gnosis: logReadsStated(facts.browser.logReads.gnosis) } },
    networks: facts.networks.map(({ id, status, tone, on }) => ({ id, status, tone, on })),
    integrationScores: facts.integrationScores.map(({ row, type, filedBy, outcome, lead, level, at }) => ({ row, type, filedBy, outcome, ...(lead === undefined ? {} : { lead }), ...(level === undefined ? {} : { level }), ...(at === undefined ? {} : { at }) })),
    models: facts.models.map(({ kind, billing, local, models, state, reason, calls, outcomes, inputTokens, outputTokens, signIn, position, on, keys, program }) => ({ kind, billing, local, models, state, reason, calls, outcomes: { ...outcomes }, inputTokens, outputTokens, ...(signIn === undefined ? {} : { signIn }), ...(position === undefined ? {} : { position }), ...(on === undefined ? {} : { on }), ...(keys === undefined ? {} : { keys }), ...(program === undefined ? {} : { program: { pathKind: program.pathKind, version: program.version, login: program.login, plan: program.plan, sessions: program.sessions, bridgeRefused: { ...program.bridgeRefused } } }) })),
    webFetch: { answers: { ...facts.webFetch.answers }, reads: facts.webFetch.reads.map(({ caller, origin, reads, outcomes, bytes }) => ({ caller, origin, reads, outcomes: { ...outcomes }, bytes })) },
    publishScan: publishScanStated(facts.publishScan),
    publishing: publishingStated(facts.publishing),
    swarmNode: { chainConfigured: facts.swarmNode.chainConfigured, key: facts.swarmNode.key, plainLeft: facts.swarmNode.plainLeft, chainCalls: Object.fromEntries(Object.entries(facts.swarmNode.chainCalls).map(([fn, outcomes]) => [fn, { ...outcomes }])), broadcasts: { allowed: facts.swarmNode.broadcasts.allowed, refused: seen(facts.swarmNode.broadcasts.refused) }, storage: { purchases: seen(facts.swarmNode.storage.purchases), batch: facts.swarmNode.storage.batch } },
    loads: facts.loads.map(({ namespace, outcome, ms, steps }) => ({ namespace, outcome, ms, steps: steps.map(({ stage, by, state, ms: took }) => ({ stage, by, state, ms: took })) })),
    recentCrashes: newest(facts.crashes, RECENT_CRASHES).map(({ kind, at, process, reason, exitCode }) => ({ kind, at, process, reason, exitCode })),
    problems: facts.problems
  }
}
