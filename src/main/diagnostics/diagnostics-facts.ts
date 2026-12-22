// The `diagnostics` block of a report: what this computer and this build are, shaped from facts main has already
// read. Every field is a plain number, a flag, or a short name; there is no address, path or free text in it, and
// the notice lists the groups (docs/privacy/notice.md, "Bug reports you send"). Pure, so the shape is tested.
import type { X11Reading } from '../graphics/x11-vulkan.js'
import { SETTINGS } from '../settings/schema.js'
import type { SettingKey } from '../settings/schema.js'
import type { RestartCounts } from '../sessions/network-service-restart.js'
import type { CookieMirrorStatus } from '../route/cookie-mirror/mirror-status.js'
import type { MirrorStatus } from '../route/proxy-mirror/mirror-status.js'
import type { NameRelayStatus } from '../route/name-relay/relay-status.js'
import type { StartupRecord } from '../startup/startup-marks.js'
import type { BareWorkersReading } from '../bare/bare-report.js'
import { newest } from './crash-records.js'
import type { CrashKind, CrashRecord } from './crash-records.js'
import { gpuDevicesOf, gpuFeaturesOf } from './gpu-reading.js'
import type { StallCounts } from './main-stalls.js'
import { ethNamesFacts } from './eth-names-facts.js'
import type { EthNames, EthNamesReading, SecureDnsReading } from './eth-names-facts.js'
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

/** The apps that hold anything, the fullest first. An idle app says nothing about why another ran out. */
export function appSocketReadings (usages: readonly AppSocketReading[]): AppSocketReading[] {
  return usages
    .filter(({ open, inFlight }) => open > 0 || inFlight > 0)
    .sort((a, b) => b.open - a.open || b.inFlight - a.inFlight)
    .slice(0, REPORTED_APPS)
    .map(({ open, inFlight, allowance }) => ({ open, inFlight, allowance }))
}

/** One TLS listener an app holds (`orivon.net.listenSecure`), as a report states it: what the app's own certificate calls itself, never the certificate, a key or a passphrase. */
export interface TlsListenerReading {
  readonly port: number
  readonly scope: 'local' | 'network'
  /** The served certificate's subject on one printable line, or `not read yet` for a `pfx` bundle until a handshake has read it. */
  readonly subject: string
  /** The certificate's expiry as Node prints it (`valid_to`), or `not read yet`. */
  readonly validTo: string
  /** Connections whose handshake failed or ran out of time. */
  readonly handshakesFailed: number
  /** The runtime's own code for the latest failure (`ERR_SSL_...`), or `none`. */
  readonly lastErrorCode: string
}

/** The most TLS listeners a report lists: the ones with the most failed handshakes. */
export const REPORTED_TLS_LISTENERS = 8

const NOT_READ_YET = 'not read yet'
const SUBJECT_CHARS = 120

/** `text` as one short printable-ASCII line: what a certificate's own words may not be trusted to be. */
function oneLine (text: string): string {
  return text.replace(/[^\x20-\x7e]/g, '?').slice(0, SUBJECT_CHARS)
}

/**
 * The TLS listeners the apps hold, the ones failing most first. Every field is picked by name and shaped: the
 * input is the broker's own report of a listener, but nothing a listener was given (a key, a passphrase, a PEM) can
 * ride an extra property into a report, and an error code that is not a code is not repeated.
 */
export function tlsListenerReadings (listeners: ReadonlyArray<{
  readonly port: number
  readonly scope: 'local' | 'network'
  readonly subject?: string
  readonly validTo?: string
  readonly handshakesFailed: number
  readonly lastErrorCode?: string
}>): TlsListenerReading[] {
  return [...listeners]
    .sort((a, b) => b.handshakesFailed - a.handshakesFailed || a.port - b.port)
    .slice(0, REPORTED_TLS_LISTENERS)
    .map(({ port, scope, subject, validTo, handshakesFailed, lastErrorCode }) => ({
      port,
      scope,
      subject: subject === undefined ? NOT_READ_YET : oneLine(subject),
      validTo: validTo === undefined ? NOT_READ_YET : oneLine(validTo),
      handshakesFailed,
      lastErrorCode: lastErrorCode === undefined ? 'none' : /^[A-Za-z0-9_]{1,64}$/.test(lastErrorCode) ? lastErrorCode : 'other'
    }))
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
    readonly tunnels: { readonly tabs: { readonly nym: number, readonly socks5: number, readonly direct: number } }
    /** How often Chromium's network service ended in this run, and how the latest hold ended: counts and one fixed word. The log ring forgets the lines of an early restart in a long run; this does not. */
    readonly networkService: RestartCounts
    /** How often the main process stopped answering for 1 s or more in this run, and the longest time: counts and milliseconds, so a report shows whether it stalled before a window ended. */
    readonly mainStalls: StallCounts
    /** Whether the system's proxy settings are copied into the sessions, and if not why: four fixed words, never an address, a URL or an exception. */
    readonly systemProxy: MirrorStatus
    /** Whether Orivon looks site addresses up itself behind the system's proxy: one of five states, the provider, whether Chromium's resolver is held, and how many connections each refusal word stopped; never a name, an address or a proxy. */
    readonly nameRelay: NameRelayStatus
    /** Whether the tunnel profiles' cookies are kept in step with normal browsing, and how many cookies that wrote, removed and failed to write: counts and one word, never a cookie or a site. */
    readonly signIns: CookieMirrorStatus
    readonly extensions: readonly ExtensionReading[]
    readonly appSockets: readonly AppSocketReading[]
    /** The TLS listeners apps hold: port, scope, the certificate's subject and expiry, and the failed handshakes (`tlsListenerReadings`). */
    readonly tlsListeners: readonly TlsListenerReading[]
    /** The Bare workers: which run (a listed key or a page on this computer, never an address), the runtime's pin state, the allow-list's state and the last refusals with their gate. */
    readonly bareWorkers: BareWorkersReading
    readonly settings: Readonly<Record<string, string | boolean | number>>
  }
  /** Why `.eth` names do or do not open (`eth-names-facts.ts` shapes it). */
  readonly ethNames: EthNamesReading
  readonly secureDns: SecureDnsReading
  readonly crashes: readonly CrashRecord[]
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
    /** The question a website is asked before it gets WebGPU: what it defaults to, and how many sites are allowed and blocked (numbers, never which). */
    readonly webgpuSites: WebGpuSitesReading
  }
  readonly displays: ReadonlyArray<{ readonly width: number, readonly height: number, readonly scale: number }>
  readonly processes: ReadonlyArray<{ readonly type: string, readonly count: number, readonly memoryMb: number }>
  readonly browser: DiagnosticsFacts['browser']
  readonly ethNames: EthNames
  /** The marks of this run's start, in milliseconds since the process was created, and how long each subsystem's start-up hook took: names and numbers only. */
  readonly startup: StartupRecord
  readonly recentCrashes: ReadonlyArray<{ readonly kind: CrashKind, readonly at: string, readonly process: string, readonly reason: string, readonly exitCode: number | null }>
}

/** How many local crash records a report lists. */
export const RECENT_CRASHES = 10

/** The settings a report states, as values only: a switch, one of a fixed list of choices or a number within fixed bounds, never an address, a path or text a person typed. `web3.*` joins whichever of its settings is a switch or a choice. */
export const REPORTED_SETTINGS: readonly SettingKey[] = [
  'appearance.theme', 'appearance.newTabBackground', 'appearance.newTabBrightness', 'privacy.cookies', 'privacy.globalPrivacyControl', 'privacy.doNotTrack', 'privacy.httpsOnly', 'privacy.secureDns', 'privacy.resolveBehindProxy',
  'performance.memorySaver', 'performance.energySaver', 'graphics.webgpuOnX11', 'startup.mode', 'spellcheck.enabled', 'developer.tools', 'extensions.developerMode', 'updates.check',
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
    browser: facts.browser,
    ethNames: ethNamesFacts(facts.ethNames, facts.secureDns),
    startup: facts.startup,
    recentCrashes: newest(facts.crashes, RECENT_CRASHES).map(({ kind, at, process, reason, exitCode }) => ({ kind, at, process, reason, exitCode }))
  }
}
