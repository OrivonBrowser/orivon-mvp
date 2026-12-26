// What the mirror of the system's proxy settings is given and what it gives back, apart from the work: the calls it asks, the facts a pass
// reports and the decision a pass comes to. Types only.

import type { SystemProxyConfig } from '../system-follow.js'
import type { MirrorCheck, MirrorReason, MirrorStatus } from './mirror-status.js'
import type { NameRouting } from './name-routing.js'
import type { WpadSource } from './discovery-sources.js'
import type { ScriptBase } from './name-script.js'
import type { SettingsSourceName, SystemSettings } from './settings-source.js'

/** What the status says of the config a pass chose, beside its reason. */
export type ConfigFacts = Pick<MirrorStatus, 'config' | 'composedFrom' | 'check' | 'bytes'>

/** What a pass came to: the config the sessions should be set to, or that the copy applied stays as it is. `copy` is the system's own settings as a plain copy, for whoever reads the exceptions from it. `state` is given where it is not told by the config (the bridge). `codeFree` says that both reads of a disagreement found manual settings with no search for a script. */
export type Decision = { readonly config: SystemProxyConfig, readonly reason: MirrorReason, readonly mode: MirrorStatus['mode'], readonly facts: ConfigFacts, readonly copy?: SystemProxyConfig, readonly base?: ScriptBase, readonly state?: MirrorStatus['state'], readonly codeFree?: boolean } | 'kept'
/** How a copy answered against Chromium's own: the same, otherwise, or a question that got no answer. */
export type Verdict = 'agrees' | 'differs' | 'unanswered'

export interface ProxyMirrorDeps {
  readonly source: SettingsSourceName
  /** What the sessions are set to where nothing is copied or composed, in place of `{ mode: 'system' }`, which reads the computer's setting: the proxy the start names, whose settings `read` gives and whose answers `systemAnswer` is asked of. */
  readonly fallback?: SystemProxyConfig
  /** Reads the settings, or undefined when this computer's cannot be read yet: the mirror then does nothing at all. Never rejects. */
  readonly read: ((patient?: boolean) => Promise<SystemSettings>) | undefined
  /** Nothing follows the system (a window held to a tunnel). */
  readonly held?: boolean
  /** The text of the proxy script at `url`, fetched direct; rejects when it cannot be. Without it, a script stays with the system. */
  readonly fetchScript?: (url: string) => Promise<string>
  /** Where the computer's own search for a proxy script would look (the addresses DHCP and DNS name), for the settings that say to look for one. Without it, a search that finds a script is left to the bridge. */
  readonly discover?: WpadSource
  /** Makes Chromium's own session read its settings and its script again, so that it answers for the script as it is now. */
  readonly reloadSystem?: () => Promise<void>
  /** Chromium's own answer for the address, from a session that stays on `{ mode: 'system' }`, or on the start's proxy where `fallback` is one. */
  readonly systemAnswer: (url: string) => Promise<string>
  /** A session of the mirror's own: set to a config to try, then asked. */
  readonly check: { readonly set: (config: SystemProxyConfig) => Promise<void>, readonly answer: (url: string) => Promise<string> }
  /** `config()` has changed: every session that follows the system takes it. Resolves with whether every one did; the mirror calls it again on its next pass when one did not. */
  readonly apply: () => Promise<boolean>
  /** What a pass reads of the computer's settings moved (the settings, a script's text, the router's lists, the probe where the system looks for a script), or Chromium's own answers for the ordinary addresses moved, and the pass applied no new config: whoever reads the system's answer about a proxy asks again, once each time they move (an answer that comes back to an earlier one has moved again). A pass that applies a config says the same through `apply`. */
  readonly changed?: () => void
  /** The environment Chromium reads where the desktop gives it no proxy; none is read without it. */
  readonly environment?: Readonly<Record<string, string | undefined>>
  /** What a script of Orivon's own is composed under now: the name front's port and the router's sets. Undefined while there is no front, which leaves every setting to the copy of the system's settings alone. */
  readonly routing?: () => NameRouting | undefined
  /** The port the bridge listens on, or undefined while it does not. A setting that cannot be copied, or whose copy Chromium's answers rejected, is carried by the bridge while there is one, and is left to the system's own config otherwise. */
  readonly bridgePort?: () => number | undefined
  /** The exact hosts a developer run maps to loopback in the launch rules, lower-case: the bridge's config bypasses them, so that Chromium resolves them itself and the launch rules carry them. None in an ordinary run. */
  readonly developerHosts?: () => readonly string[]
  /** The exact hosts the launch's own resolver rules send to an address that is not public (`../launch-mapped-hosts.ts`): bypassed by the bridge's config as a developer run's names are, since the bridge would refuse such a name and the launch's rule, not a lookup, put it there. */
  readonly launchMapped?: () => readonly string[]
  readonly log?: (line: string) => void
}

/** What a pass saw and decided, for whoever follows the mirror instead of reading the settings again. */
export interface MirrorPass {
  readonly status: MirrorStatus
  /** Chromium's own answer for each of `BASE_CANARIES`, in their order, as the pass asked it; `unanswered` for a question that got none. */
  readonly answers: readonly string[]
  /** Moves when a read found other settings, or another text of the script they name. A failed read moves nothing. */
  readonly revision: number
}

export interface ProxyMirror {
  /** What the sessions that follow the system are set to now; `{ mode: 'system' }` (the start's proxy where `fallback` is one) until a copy has been checked. */
  config: () => SystemProxyConfig
  /** The composed script the sessions are set to now, or undefined when they are on a copy of the system's settings or on its own config. */
  composedConfig: () => SystemProxyConfig | undefined
  /** The bridge's config while the sessions are set to it, or undefined when they are on a copy, a composed script or the system's own config. */
  bridgeConfig: () => SystemProxyConfig | undefined
  /** The routing `config` was composed under, for a script this mirror composed and that very object, however long ago; undefined for any other config. What a session set to it does with a name is told by it. */
  routingOf: (config: SystemProxyConfig) => NameRouting | undefined
  /** The system's manual settings as a plain copy (their exceptions are what the name relay reads), or `config()` where there is none. */
  copiedConfig: () => SystemProxyConfig
  /** Whether `config` is the one that points a session at the bridge, whichever port it had. */
  isBridge: (config: SystemProxyConfig) => boolean
  /**
   * The computer's proxy asked the bridge for a sign-in, which Orivon does not pass on: the sessions go back to `{ mode: 'system' }` at once. The bridge is tried again for another setting at once and for the
   * same one after `SIGN_IN_RETRY_MS`, unless `connectionBased` (the challenge was NTLM or Negotiate, which no retry can pass): that setting then stays on the system's own handling until the computer's setting changes.
   */
  signIn: (connectionBased?: boolean) => void
  status: () => MirrorStatus
  /** Calls `listener` at the end of every pass, including one that changed nothing, with what that pass saw, and when Chromium's answers move between two or during one, with nothing told of the settings yet. Returns the call that removes it. A listener that throws is skipped and the mirror goes on. */
  onPass: (listener: (pass: MirrorPass) => void) => () => void
  /** Reads once (bounded), then keeps reading. Resolves with nothing read at all when this computer's settings cannot be read yet. */
  start: () => Promise<void>
  /** Reads, checks and applies once; resolves when that ended. */
  refresh: () => Promise<void>
  /** The settings read now, for a window held to a tunnel, whose mirror reads and applies none; undefined in any other window. Nothing is kept or applied. */
  look: () => Promise<MirrorStatus | undefined>
  /** Resolves when the read or question that may say something has ended, starting one where none is under way (`mirror-status.ts`). */
  nextFinding: () => Promise<void>
  /** Calls `listener` whenever the mirror has just looked and can tell. Returns the call that removes it. */
  onTold: (listener: () => void) => () => void
  stop: () => void
}
