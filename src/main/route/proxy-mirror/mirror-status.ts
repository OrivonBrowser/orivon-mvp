// What the mirror of the system's proxy settings is doing, as a handful of fixed words: the one place `orivon://report` and the
// log read it from. No address, URL or exception is ever part of it. Pure.

import type { SettingsSourceName, SystemSettings } from './settings-source.js'

/** `copied`: sessions are set to the mirrored config. Any other reason: they follow the system's own. `starting`: no read yet, or a read has found settings the pass is still checking. `unfetched`: the system names a script that could not be fetched, or is not at an `http:` or `https:` address. */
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

/**
 * What Chromium answered, from a session on the system's own config, when asked which proxy carries two ordinary addresses, where the
 * settings say to look for a script. `direct`: both DIRECT, in a sample taken after the settings were last read and not long ago.
 * `not-direct`: a proxy. `unsure`: no sample since the last read, one with no answer, or the last is too old.
 */
export type MirrorProbe = 'direct' | 'not-direct' | 'unsure'

export interface MirrorStatus {
  /** Where the settings are kept; `none` before the mirror has started. */
  readonly source: SettingsSourceName | 'none'
  /** What the last read came to; `unknown` before there was one. */
  readonly mode: SystemSettings['kind'] | 'unknown'
  readonly state: 'mirrored' | 'system'
  readonly reason: MirrorReason
  /** Only where `mode` is `detect`: the one fact that tells a search for a script that finds none from one that may find a script. */
  readonly probe?: MirrorProbe
  /** Manual settings no copy agreed with, which name no script and no search for one. */
  readonly codeFree?: true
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
