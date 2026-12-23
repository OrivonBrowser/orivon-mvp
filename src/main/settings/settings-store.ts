// The person's settings for this profile: what they chose, with a default for
// everything they did not. Only choices that differ from the default are
// written, so a default that improves reaches everyone who never touched it.
import { mkdirSync } from 'node:fs'
import { copyFile, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { whileHeldAsync, writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'
import { SETTINGS, isChoosable, isSettingKey, validateSetting } from './schema.js'
import { SETTINGS_FILE_VERSION, isSettingsFile, retiredFromFile, settingsFromFile } from './settings-file.js'
import type { KeptRetiredKey } from './settings-file.js'
import type { SettingKey, SettingValue, SettingsValues } from './schema.js'

/** Why the file could not be read, without its text: a parse error quotes the start of the file, which may hold a key that secret-scrub.ts has not been told of yet. */
function readFailure (error: unknown): string {
  return error instanceof SyntaxError ? 'it is not valid JSON' : (error as NodeJS.ErrnoException).code ?? 'it could not be read'
}

export type SetResult = { readonly ok: true } | { readonly ok: false, readonly reason: 'unknown-key' | 'invalid-value' | 'locked' }

export interface SettingChange {
  readonly key: SettingKey
  readonly value: SettingValue
}

/** Every setting's effective value, and which of them differ from the default. */
export interface SettingsSnapshot {
  readonly values: Readonly<Record<SettingKey, SettingValue>>
  readonly changed: readonly SettingKey[]
}

export class SettingsStore {
  private readonly overrides = new Map<SettingKey, SettingValue>()
  private readonly retired = new Map<KeptRetiredKey, unknown>()
  private readonly listeners = new Set<(change: SettingChange) => void>()
  private loading: Promise<void> | null = null
  private atStart: Readonly<Record<SettingKey, SettingValue>> | null = null
  private unreadable = false
  private readonly writer = new DebouncedWriter(async () => { this.writeNow() })

  /** `held` is a value this process is held to for its whole life (a private window that must go through one tunnel): it is read as that value whatever the file says, and no change reaches it. */
  constructor (private readonly filePath: string, private readonly held: ReadonlyMap<SettingKey, SettingValue> = new Map()) {}

  /** The settings this process is held to, which the Settings page shows as fixed. */
  heldKeys (): readonly SettingKey[] {
    return [...this.held.keys()]
  }

  /** Reads the file once, however many callers ask. A missing, unreadable or
   * corrupt file, and any entry the schema would refuse, leaves the default:
   * a browser that will not start over its own settings file is worse than
   * one that forgot a choice. */
  load (): Promise<void> {
    this.loading ??= this.readFromDisk().then(() => { this.atStart = this.snapshot().values })
    return this.loading
  }

  /** Whether the file has been read: before that every setting reads as its default, so a reader that acts on a choice waits for this. */
  isLoaded (): boolean {
    return this.atStart !== null
  }

  private async readFromDisk (): Promise<void> {
    let parsed: unknown
    try {
      // A file another program holds for a moment is not one that cannot be used.
      parsed = JSON.parse(await whileHeldAsync(async () => await readFile(this.filePath, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(`[orivon] settings file unreadable, using defaults: ${readFailure(error)}`)
        await this.holdTunnelOn()
      }
      return
    }
    if (!isSettingsFile(parsed)) {
      console.warn('[orivon] settings file is not one this version reads, using defaults')
      await this.holdTunnelOn()
      return
    }
    const { overrides, dropped } = settingsFromFile(parsed)
    for (const [key, value] of overrides) this.overrides.set(key, value)
    for (const [key, value] of retiredFromFile(parsed)) this.retired.set(key, value)
    if (dropped > 0) console.warn(`[orivon] ${String(dropped)} setting(s) in the settings file were not valid and were ignored`)
  }

  /**
   * The file that holds the choices cannot be used, so what the person chose about the tunnel is not known: the whole browser
   * goes through it (the build's own, unless the defaults say otherwise) until they say otherwise. A copy of the file is kept
   * beside it, since the next change written replaces it.
   */
  private async holdTunnelOn (): Promise<void> {
    this.unreadable = true
    this.overrides.set('network.tunnel.everywhere', true)
    try {
      await copyFile(this.filePath, `${this.filePath}.unreadable`)
    } catch (error) {
      console.warn('[orivon] could not keep a copy of the settings file that cannot be read:', error)
    }
  }

  /** Whether the settings file was there but could not be used, so that the tunnel was left on for the whole browser. */
  fileUnreadable (): boolean {
    return this.unreadable && this.overrides.get('network.tunnel.everywhere') === true
  }

  get<K extends SettingKey>(key: K): SettingsValues[K] {
    // Every value that reaches the map passed validateSetting for this key.
    return (this.held.get(key) ?? this.overrides.get(key) ?? SETTINGS[key].default) as SettingsValues[K]
  }

  /** What the file held under a key the registry of integrations has taken over, as the file gave it; undefined when it held none. Read-only: nothing in the Settings page can change it. */
  retiredValue (key: KeptRetiredKey): unknown {
    return this.retired.get(key)
  }

  /** The key's owner has acted on it for good: the file is written without it. */
  dropRetired (key: KeptRetiredKey): void {
    if (this.retired.delete(key)) this.writer.schedule()
  }

  isDefault (key: SettingKey): boolean {
    return this.get(key) === SETTINGS[key].default
  }

  snapshot (): SettingsSnapshot {
    const values = {} as Record<SettingKey, SettingValue>
    for (const key of Object.keys(SETTINGS) as SettingKey[]) values[key] = this.get(key)
    return { values, changed: (Object.keys(SETTINGS) as SettingKey[]).filter((key) => this.get(key) !== SETTINGS[key].default) }
  }

  /** Every value as the file gave it at start, for a setting that is read once, when the process starts. */
  valuesAtStart (): Readonly<Record<SettingKey, SettingValue>> {
    return this.atStart ?? this.snapshot().values
  }

  /** `key` and `value` come from the Settings page, so both are checked. */
  set (key: string, value: unknown): SetResult {
    if (!isSettingKey(key)) return { ok: false, reason: 'unknown-key' }
    const accepted = validateSetting(SETTINGS[key], value)
    if (accepted === undefined || !isChoosable(key, accepted)) return { ok: false, reason: 'invalid-value' }
    if (this.held.has(key)) return { ok: false, reason: 'locked' }
    this.apply(key, accepted)
    return { ok: true }
  }

  reset (key: string): SetResult {
    if (!isSettingKey(key)) return { ok: false, reason: 'unknown-key' }
    if (this.held.has(key)) return { ok: false, reason: 'locked' }
    this.apply(key, SETTINGS[key].default)
    return { ok: true }
  }

  resetAll (): void {
    for (const key of [...this.overrides.keys()]) if (!this.held.has(key)) this.apply(key, SETTINGS[key].default)
  }

  /** Returns the removal: a window that closes must stop listening. */
  onChange (listener: (change: SettingChange) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Resolves once the file reflects every change made so far. */
  async flush (): Promise<void> {
    await this.writer.flush()
  }

  private apply (key: SettingKey, value: SettingValue): void {
    if (this.get(key) === value) return
    // The person has now said what they want about the tunnel: the file's state no longer explains it.
    if (key === 'network.tunnel.everywhere') this.unreadable = false
    if (value === SETTINGS[key].default) this.overrides.delete(key)
    else this.overrides.set(key, value)
    this.writer.schedule()
    for (const listener of this.listeners) listener({ key, value })
  }

  private writeNow (): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileAtomic(this.filePath, JSON.stringify({ version: SETTINGS_FILE_VERSION, values: { ...Object.fromEntries(this.retired), ...Object.fromEntries(this.overrides) } }, null, 2))
    } catch (error) {
      console.error('[orivon] failed to persist settings:', error)
      throw error
    }
  }
}
