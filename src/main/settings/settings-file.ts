// Reading the settings file: what its text holds, validated against the schema, with no file access in the pure
// part. The store reads it with the rest of start-up; `readSettingBeforeReady` reads one value ahead of everything,
// for a setting that Chromium takes as a command-line switch before the first window.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isLoadOrderText } from '../../protocols/resolution/load-order.js'
import { carriedSettingsOf } from '../preinstalled/carried-settings.js'
import { SETTINGS, isSettingKey, validateSetting } from './schema.js'
import type { SettingKey, SettingValue, SettingsValues } from './schema.js'

/** The version the store writes. Version 1 files are read too, and gain the choices their version never had (`fromVersion1`). */
export const SETTINGS_FILE_VERSION = 2

export interface ParsedSettings {
  /** Every accepted entry that differs from its default: the only ones the store keeps. */
  readonly overrides: ReadonlyMap<SettingKey, SettingValue>
  /** Entries the schema refused. */
  readonly dropped: number
}

/**
 * A file written before the route had a choice of where it leaves holds an address and no choice: that person set up
 * their own SOCKS5 server, so that stays their choice. Only the file's version says so, because a choice left at its
 * default is never written, so a version 2 file with an address and no choice is a person who chose Nym.
 */
function fromVersion1 (overrides: Map<SettingKey, SettingValue>): void {
  const address = overrides.get('network.route.proxy')
  if (typeof address === 'string' && address !== '' && !overrides.has('network.route.kind')) overrides.set('network.route.kind', 'socks5')
}

/** Settings an earlier build wrote that a later one folds into another: read once into the successor, never counted as refused, and not written back. */
const RETIRED_KEYS: ReadonlySet<string> = new Set(['web3.ipfsSource'])

/**
 * Settings the registry of integrations has taken over. They are no longer settings, but the file keeps them verbatim
 * until the owner of what replaced them has acted on them and says so (`SettingsStore.dropRetired`): a value the
 * registry could not keep for good (a provider on this computer, which lives until the browser quits) must be read again at
 * the next start. Unlike `RETIRED_KEYS`, which is read once and never written, these are read and written back. The settings a package's row took over
 * (`RowCarry.setting`) are kept the same way, until the row's mode has been carried. The list is read at each call, not when the module loads: the build's list of
 * packets is a module this one must not wait for.
 */
export const keptRetiredKeys = (): readonly string[] => ['web3.scoreProvider', 'web3.loadOrder', ...carriedSettingsOf()]
export type KeptRetiredKey = string

const isKeptRetiredKey = (key: string): boolean => keptRetiredKeys().includes(key)

/** Whether `parsed` is the content of a settings file of a version this build reads. */
export function isSettingsFile (parsed: unknown): boolean {
  if (typeof parsed !== 'object' || parsed === null) return false
  const { version, values } = parsed as { version?: unknown, values?: unknown }
  return (version === SETTINGS_FILE_VERSION || version === 1) && typeof values === 'object' && values !== null
}

/** What a parsed settings file holds; nothing at all when it is not a settings file of a version this build reads. */
export function settingsFromFile (parsed: unknown): ParsedSettings {
  const overrides = new Map<SettingKey, SettingValue>()
  const version = typeof parsed === 'object' && parsed !== null ? (parsed as { version?: unknown }).version : undefined
  if (typeof parsed !== 'object' || parsed === null || (version !== SETTINGS_FILE_VERSION && version !== 1)) return { overrides, dropped: 0 }
  const values = (parsed as { values?: unknown }).values
  if (typeof values !== 'object' || values === null) return { overrides, dropped: 0 }
  let dropped = 0
  for (const [key, value] of Object.entries(values)) {
    if (RETIRED_KEYS.has(key) || isKeptRetiredKey(key)) continue
    const accepted = isSettingKey(key) ? validateSetting(SETTINGS[key], value) : undefined
    if (accepted === undefined || !isSettingKey(key)) { dropped += 1; continue }
    if (accepted !== SETTINGS[key].default) overrides.set(key, accepted)
  }
  if (version === 1) fromVersion1(overrides)
  return { overrides, dropped }
}

/** The order, in the words an earlier build spelled it in, that the choice of the public gateways over the node meant, with no word for a row the choice said nothing about (a word for the Swarm node row would give that row a mode the person never chose): the packet's rows take the words over (`parseLoadOrder`'s second argument). */
const GATEWAYS_CHOSEN_ORDER = 'owner:on ipfs-node:off ipfs-gateways:on https:on http:off'

/**
 * The retired keys a settings file holds that stay in it, with the values as the file gave them; nothing for text that is not a settings file of a version this build reads.
 * `web3.ipfsSource` (the node, or public gateways), which earlier builds wrote, is read as the load order it meant: a file that chose the gateways and holds no
 * order holds the default order with the gateways On and the node Off as its `web3.loadOrder`; the node was the default, so any other file changes nothing. The
 * order is written back in its place and `web3.ipfsSource` is not, because kept, it would read as the gateways again once the person had moved the order back to the default.
 */
export function retiredFromFile (parsed: unknown): ReadonlyMap<KeptRetiredKey, unknown> {
  const kept = new Map<KeptRetiredKey, unknown>()
  if (!isSettingsFile(parsed)) return kept
  const values = (parsed as { values: Record<string, unknown> }).values
  for (const [key, value] of Object.entries(values)) {
    if (isKeptRetiredKey(key)) kept.set(key, value)
  }
  if (values['web3.ipfsSource'] === 'gateways' && !isLoadOrderText(values['web3.loadOrder'])) kept.set('web3.loadOrder', GATEWAYS_CHOSEN_ORDER)
  return kept
}

/** The saved value of `key`, or its default when the file is missing, unreadable or does not hold it. Synchronous, and never throws. */
export function readSettingBeforeReady<K extends SettingKey> (filePath: string, key: K): SettingsValues[K] {
  let overrides: ParsedSettings['overrides']
  try {
    overrides = settingsFromFile(JSON.parse(readFileSync(filePath, 'utf8'))).overrides
  } catch {
    return SETTINGS[key].default as SettingsValues[K]
  }
  return (overrides.get(key) ?? SETTINGS[key].default) as SettingsValues[K]
}

/**
 * Whether the settings file is there but cannot be used: not readable, not JSON, or not a settings file of a version this
 * build reads. A file that is missing is no problem (the defaults apply). Synchronous, and never throws.
 */
export function settingsFileProblem (filePath: string): 'unreadable' | undefined {
  try {
    if (!existsSync(filePath)) return undefined
    return isSettingsFile(JSON.parse(readFileSync(filePath, 'utf8'))) ? undefined : 'unreadable'
  } catch {
    return 'unreadable'
  }
}

/** Whether the whole browser goes through the tunnel at start: the saved setting, or on when the file that holds it cannot be used, so that a damaged file never sends anything around the tunnel. */
export function everywhereBeforeReady (filePath: string): boolean {
  return settingsFileProblem(filePath) !== undefined || readSettingBeforeReady(filePath, 'network.tunnel.everywhere')
}

/**
 * What a private window held to Nym is held to: the whole browser through the tunnel, the tunnel Nym, Nym allowed to
 * run, and no proxy address (the person's own proxy is not for this window to edit, show or test). The Ethereum and Gnosis servers are
 * Orivon's too, and the person's own are left out of the copy: an address with a key in it would tie this window's lookups to
 * the person's account. The settings copy it starts from is written with these (`forceSettingsFile`), so the first thing the process reads
 * already says so, and its settings store reads them whatever the file holds and refuses a change to any of them.
 */
export const NYM_HELD_SETTINGS: ReadonlyMap<SettingKey, SettingValue> = new Map<SettingKey, SettingValue>([
  ['network.tunnel.everywhere', true],
  ['network.route.kind', 'nym'],
  ['network.nym.enabled', true],
  ['network.route.proxy', ''],
  ['web3.ethServers', 'orivon'],
  ['web3.ethRpcs', ''],
  ['web3.ethBeacon', ''],
  ['web3.gnosisServers', 'orivon'],
  ['web3.gnosisRpcs', ''],
  ['web3.gnosisBeacon', '']
])

/**
 * Writes `forced` into the settings file at `filePath`, keeping every other choice it holds (a file that is missing or cannot
 * be used starts empty). Through the same version and checks the store reads with, never by editing its text. Throws when the
 * file cannot be written: the caller then does not start the session, because a session that was to be held to a tunnel
 * must not start without it.
 */
export function forceSettingsFile (filePath: string, forced: ReadonlyMap<SettingKey, SettingValue>): void {
  let values: Record<string, SettingValue> = {}
  try {
    values = Object.fromEntries(settingsFromFile(JSON.parse(readFileSync(filePath, 'utf8'))).overrides)
  } catch {
    // Missing or unusable: nothing to keep.
  }
  for (const [key, value] of forced) {
    if (validateSetting(SETTINGS[key], value) !== value) throw new Error(`${key} cannot hold that value`)
    values[key] = value
  }
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 })
  writeFileAtomic(filePath, JSON.stringify({ version: SETTINGS_FILE_VERSION, values }, null, 2))
}
