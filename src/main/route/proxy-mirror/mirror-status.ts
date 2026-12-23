// What the mirror of the system's proxy settings is doing, as a handful of fixed words and one number: the one place `orivon://report` and
// the log read it from. No address, URL, exception or script text is ever part of it. Pure.

import type { BridgeReading } from '../bridge/bridge-counts.js'
import type { FollowKind } from '../system-follow.js'
import type { SettingsSourceName, SystemSettings } from './settings-source.js'

/** `copied`: sessions are set to the mirrored config. `sign-in`: the computer's proxy asked the bridge for a sign-in, so the sessions follow the system's own config, which can answer one. Any other reason: they follow the system's own, or the bridge carries the setting (`state` says which). `starting`: no read yet, or a read has found settings the pass is still checking. `unfetched`: the system names a script that could not be fetched, or is not at an `http:` or `https:` address. */
export type MirrorReason =
  | 'copied'
  | 'starting'
  | 'held'
  | 'no-reader'
  | 'no-proxy'
  | 'unfetched'
  | 'detect'
  | 'unsupported'
  | 'unreadable'
  | 'disagrees'
  | 'sign-in'

/**
 * What Chromium answered, from a session on the system's own config, when asked which proxy carries two ordinary addresses, where the
 * settings say to look for a script. `direct`: both DIRECT, in a sample taken after the settings were last read and not long ago.
 * `not-direct`: a proxy. `unsure`: no sample since the last read, one with no answer, or the last is too old.
 */
export type MirrorProbe = 'direct' | 'not-direct' | 'unsure'

/** What the sessions that follow the system are set to: Orivon's composed script, a copy of the system's settings with the names the verifier serves left out, the bridge, or the system's own config. */
export type MirrorConfigKind = 'composed' | 'copied' | 'bridge' | 'system'

/** What the last check of a candidate came to: `agrees` or `differs` against Chromium's own answers, `unanswered` when a session gave none, `skipped` when none was made (no name front yet, or settings the composer does not carry). */
export type MirrorCheck = 'agrees' | 'differs' | 'unanswered' | 'skipped'

export interface MirrorStatus {
  /** Where the settings are kept; `none` before the mirror has started. */
  readonly source: SettingsSourceName | 'none'
  /** What the last read came to; `unknown` before there was one. */
  readonly mode: SystemSettings['kind'] | 'unknown'
  /** `mirrored`: a copy or a composed script. `bridged`: the setting is not copied and the bridge carries every host as the computer's setting says. `system`: the sessions follow the system's own config. */
  readonly state: 'mirrored' | 'bridged' | 'system'
  readonly reason: MirrorReason
  /** Only where `mode` is `detect`: the one fact that tells a search for a script that finds none from one that may find a script. */
  readonly probe?: MirrorProbe
  /** Only where the sessions are left on the system's own config: manual settings no copy agreed with, which name no script and no search for one. */
  readonly codeFree?: true
  /** What the sessions that follow the system are set to now. */
  readonly config?: MirrorConfigKind
  /** Where `config` is `composed`: what the computer's own answer in the script was made from; `discovered` is a script the computer found by itself (`discovered-script.ts`), where the settings only say to look for one. */
  readonly composedFrom?: 'direct' | 'manual' | 'script' | 'discovered'
  /** How the last candidate of the composer was checked, so that a report says why a setting stayed on the older copy. */
  readonly check?: MirrorCheck
  /** Where `config` is `composed`: the size of the script in bytes, never its text, which may hold a proxy's password. */
  readonly bytes?: number
  /** How many of the sessions that follow the system are set to each kind of config; added by the route subsystem, which holds the sessions. */
  readonly sessions?: Readonly<Record<FollowKind, number>>
  /** What the bridge has carried and refused, in counts and fixed words; added by the route subsystem, which holds the bridge. */
  readonly bridge?: BridgeReading
}

/** Why a setting the mirror neither copies nor composes is left to the system, by what its read came to. */
export const STAY_REASON: Readonly<Record<Exclude<SystemSettings['kind'], 'manual' | 'script'>, MirrorReason>> = {
  none: 'no-proxy', detect: 'detect', unsupported: 'unsupported', unreadable: 'unreadable'
}

/** The log line for a status: what the mirror did with the settings, in words that stay the same however the sessions are set. */
export function statusWords (status: MirrorStatus): string {
  return `[route] system proxy: ${status.state === 'mirrored' ? 'copied' : status.state === 'bridged' ? 'carried by the bridge' : 'left to the system'} (${status.source}, ${status.mode}, ${status.reason})`
}

const NOT_STARTED: MirrorStatus = { source: 'none', mode: 'unknown', state: 'system', reason: 'starting' }

let current: (() => MirrorStatus) | undefined

/** Called once at start by whoever runs the mirror. */
export function setMirrorStatusSource (next: (() => MirrorStatus) | undefined): void {
  current = next
}

export function mirrorStatus (): MirrorStatus {
  return current?.() ?? NOT_STARTED
}

/** Whether nothing can be told yet, so that a later look may say something else: a read still to come or being checked, one that failed, or no answer of Chromium's to go by. */
export function nothingTold (status: MirrorStatus): boolean {
  return status.reason === 'starting' || status.reason === 'unreadable' || status.probe === 'unsure'
}

/** What whoever runs the mirror offers to someone waiting for it. */
export interface MirrorWaits {
  /** Resolves when the next read or question has ended, starting one where none is under way; at once where none is coming. */
  readonly next: () => Promise<void>
  /** Calls `listener` whenever the mirror has just looked and can tell. Returns the call that removes it. */
  readonly onTold: (listener: () => void) => () => void
}

let waits: MirrorWaits | undefined

/** Called once at start by whoever runs the mirror. */
export function setMirrorWaits (next: MirrorWaits | undefined): void {
  waits = next
}

export async function nextFinding (): Promise<void> {
  await waits?.next()
}

export function whenTold (listener: () => void): () => void {
  return waits?.onTold(listener) ?? (() => {})
}
