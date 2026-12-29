// What the page knows about the settings, kept in step with main: loaded once,
// then updated by what this page changes and by changes made elsewhere while it
// is open (another Settings tab, a reset).
import type { SettingDescription } from '../../../main/settings/schema.js'
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { DownloadsState } from './downloads-state.js'
import { EnginesState } from './engines-state.js'
import { PrivacyState } from './privacy-state.js'
import { ProfileState } from './profile-words.js'
import { ShortcutsState } from './shortcuts-state.js'
import { UpdatesState } from './updates-state.js'
import { UsageState } from './usage-state.js'
import { Web3State } from './web3-state.js'
import { coalesce } from '../shared/coalesce.js'
import { SETTINGS_PARTS, type SettingsPart, type SettingsPartDef } from './settings-parts.js'

export interface AboutInfo {
  readonly version: string
  readonly electron: string
  readonly chromium: string
  readonly node: string
  readonly platform: string
  readonly userAgent: string
  readonly developerMode: boolean
  /** A Microsoft Store install: the Store delivers its updates. */
  readonly updatesFromStore: boolean
}

interface GetReply {
  readonly descriptions: readonly SettingDescription[]
  readonly values: Readonly<Record<string, unknown>>
  /** The values this process started with, for a setting that is read only then. */
  readonly atStart: Readonly<Record<string, unknown>>
  /** The settings this process is held to for its whole life: shown as they are, and fixed. */
  readonly held?: readonly string[]
}

type Outcome = { readonly ok: true } | { readonly ok: false, readonly reason: string }

export class SettingsState {
  readonly descriptions = new Map<string, SettingDescription>()
  private readonly values = new Map<string, unknown>()
  private readonly valuesAtStart = new Map<string, unknown>()
  private readonly held = new Set<string>()
  about: AboutInfo | null = null
  readonly shortcuts: ShortcutsState
  readonly privacy: PrivacyState
  readonly downloads: DownloadsState
  readonly engines: EnginesState
  readonly usage: UsageState
  readonly updates: UpdatesState
  readonly web3: Web3State
  /** The names of the rows this profile holds, which the rows of Settings that name a service read. */
  readonly profile: ProfileState
  /** This profile and the others, and whether this window is private. */
  profiles: { readonly profiles: ReadonlyArray<{ readonly id: string, readonly name: string, readonly current: boolean }>, readonly isPrivate: boolean, readonly tunnel?: string } | null = null
  private readonly listeners = new Set<() => void>()
  private readonly parts = new Map<string, SettingsPart>()
  private shower: ((section: string, rest: string) => void) | null = null
  private readonly reloadProfilesCoalesced: () => void

  constructor (private readonly bridge: OrivonInternal = internalBridge(), partDefs: readonly SettingsPartDef[] = SETTINGS_PARTS) {
    this.shortcuts = new ShortcutsState(bridge, () => { this.notify() })
    this.privacy = new PrivacyState(bridge, () => { this.notify() })
    this.downloads = new DownloadsState(bridge, () => { this.notify() })
    this.engines = new EnginesState(bridge, () => { this.notify() })
    this.usage = new UsageState(bridge, () => { this.notify() })
    this.updates = new UpdatesState(bridge, () => { this.notify() })
    this.web3 = new Web3State(bridge)
    this.profile = new ProfileState(bridge, () => { this.notify() })
    for (const def of partDefs) this.parts.set(def.name, def.create(bridge, () => { this.notify() }, (section, rest) => { this.showSection(section, rest) }))
    // A rename made close together with a colour change, or several profile
    // windows starting at once, can each fire `profiles.changed` -- coalesced
    // the same way `apps.changed`/`privacy.changed` already are.
    this.reloadProfilesCoalesced = coalesce(() => { void this.reloadProfiles() })
  }

  async load (): Promise<void> {
    const reply = await this.bridge.request('settings', { type: 'get' }) as GetReply
    for (const description of reply.descriptions) this.descriptions.set(description.key, description)
    for (const [key, value] of Object.entries(reply.values)) this.values.set(key, value)
    for (const [key, value] of Object.entries(reply.atStart)) this.valuesAtStart.set(key, value)
    this.held.clear()
    for (const key of reply.held ?? []) this.held.add(key)
    this.about = await this.bridge.request('about', {}) as AboutInfo
    await this.shortcuts.load()
    await this.privacy.load()
    await this.web3.load()
    await this.downloads.load()
    await this.engines.load()
    await this.updates.load()
    for (const part of this.parts.values()) await part.load?.()
    this.profiles = await this.bridge.request('profiles', { type: 'list' }) as SettingsState['profiles']
    this.bridge.onEvent((topic, payload) => {
      // The names of the rows the page holds follow the registry; the event still goes on to whoever takes it.
      if (topic === 'integrations.changed') void this.profile.read()
      if (this.shortcuts.handle(topic, payload)) return
      if (this.web3.handle(topic, payload)) { this.notify(); return }
      this.downloads.handle(topic, payload)
      if (this.engines.handle(topic, payload)) return
      if (this.privacy.handle(topic)) return
      if (this.usage.handle(topic)) return
      if (this.updates.handle(topic, payload)) return
      for (const part of this.parts.values()) if (part.handle?.(topic, payload) === true) return
      if (topic === 'profiles.changed') { this.reloadProfilesCoalesced(); return }
      if (topic !== 'settings.changed') return
      const change = payload as { key: string, value: unknown }
      this.values.set(change.key, change.value)
      this.notify()
    })
    void this.profile.read()
  }

  private async reloadProfiles (): Promise<void> {
    this.profiles = await this.bridge.request('profiles', { type: 'list' }) as SettingsState['profiles']
    this.notify()
  }

  /** Asks main's domain for this page (a feature's own commands) and returns its answer. */
  async request (domain: string, command: object): Promise<unknown> {
    return await this.bridge.request(domain, command)
  }

  /** A feature's own state, registered in `settings-parts.ts`. */
  part<P extends SettingsPart = SettingsPart> (name: string): P {
    const part = this.parts.get(name)
    if (part === undefined) throw new Error(`no Settings part is registered as ${name}`)
    return part as P
  }

  /** This window is held to the value of `key` (a private window that always goes through one tunnel): it cannot be changed here. */
  isHeld (key: string): boolean {
    return this.held.has(key)
  }

  value (key: string): unknown {
    return this.values.get(key)
  }

  description (key: string): SettingDescription | undefined {
    return this.descriptions.get(key)
  }

  /** The value is not what this process started with: a setting read only at start is waiting for a restart. */
  isChangedSinceStart (key: string): boolean {
    return this.values.get(key) !== this.valuesAtStart.get(key)
  }

  isChanged (key: string): boolean {
    return this.values.get(key) !== this.descriptions.get(key)?.default
  }

  /** Returns why main refused, or null when it took the value. */
  async set (key: string, value: unknown): Promise<string | null> {
    return await this.apply({ type: 'set', key, value }, key, value)
  }

  async reset (key: string): Promise<void> {
    await this.apply({ type: 'reset', key }, key, this.descriptions.get(key)?.default)
  }

  async resetAll (): Promise<void> {
    await this.bridge.request('settings', { type: 'resetAll' })
    // A setting this window is held to keeps its value.
    for (const description of this.descriptions.values()) if (!this.held.has(description.key)) this.values.set(description.key, description.default)
    this.notify()
  }

  /** Starts a private window: a browser of its own. */
  async openPrivate (): Promise<void> {
    await this.bridge.request('profiles', { type: 'newPrivate' })
  }

  /** Takes the person to another of the shell's own pages, in this window. */
  async openPage (page: string, path?: string): Promise<void> {
    await this.bridge.request('pages', { type: 'open', page, ...(path === undefined ? {} : { path }) })
  }

  /** Shows `rest` of the section `section` in this page, without loading it again. A page that has not said how does nothing. */
  showSection (section: string, rest = ''): void {
    this.shower?.(section, rest)
  }

  /** The page says how a link inside Settings moves it. */
  onShowSection (shower: (section: string, rest: string) => void): void {
    this.shower = shower
  }

  onChange (listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private async apply (command: object, key: string, value: unknown): Promise<string | null> {
    const outcome = await this.bridge.request('settings', command) as Outcome | undefined
    if (outcome?.ok !== true) return 'That value is not allowed.'
    this.values.set(key, value)
    this.notify()
    return null
  }

  private notify (): void {
    for (const listener of this.listeners) listener()
  }
}
