// How core reads the settings of the node it publishes through, without holding them: the package that owns them (src/packages/ipfs/) fills the hook once, when the
// standards are installed. Until then, and in a unit test, the defaults answer and nothing is carried. Core names no setting: the package decides what the earlier
// version kept in the browser's own settings and what of it moves.

import type { SettingKey } from '../settings/schema.js'

/** The settings the package keeps, as core names them in a change: the lookup service the node may ask, the relay a site is published through, and whether published sites stay announced. */
export type NodeSetting = 'lookupService' | 'relay' | 'announce'

/** What an earlier version kept in the browser's own settings, as the package reads it once and forgets what it took in. */
export interface EarlierSettings {
  readonly get: (key: string) => unknown
  /** Puts the setting back to its default: how the browser forgets its copy. */
  readonly reset: (key: string) => void
}

export interface NodeSettingsPort {
  /** Whether the node may ask a lookup service, as well as its network, who holds a site. */
  readonly lookupService: () => boolean
  /** The circuit relay a published site is reached through, empty for none. */
  readonly publishRelay: () => string
  /** Whether published sites stay announced and renewed. */
  readonly keepAnnounced: () => boolean
  /** Changes one setting; false when the value is not one it takes. A change reaches `onChange`. */
  readonly set: (setting: NodeSetting, value: unknown) => boolean
  /** Told of each change the person makes, never of a carry: what moves from an earlier version starts nothing. Returns the removal. */
  readonly onChange: (listener: (setting: NodeSetting) => void) => () => void
  /** Takes in what an earlier version kept, once, after the browser's settings are read. It writes values and starts nothing. */
  readonly carryEarlier: (earlier: EarlierSettings) => void
}

const NONE: NodeSettingsPort = {
  lookupService: () => true,
  publishRelay: () => '',
  keepAnnounced: () => true,
  set: () => false,
  onChange: () => () => {},
  carryEarlier: () => {}
}

let current: NodeSettingsPort = NONE

export function setNodeSettings (next: NodeSettingsPort): void {
  current = next
}

/** The settings of the node, as the package that owns them gives them. */
export function nodeSettings (): NodeSettingsPort {
  return current
}

/** Takes the package's settings away; for a test. */
export function clearNodeSettings (): void {
  current = NONE
}

/** What a change of a setting starts in core: the holds of the published sites, the router's port, and the node itself. */
export interface NodeSettingEffects {
  readonly publishingChanged: () => void
  readonly portChanged: () => void
  readonly nodeChanged: (setting: NodeSetting) => void
}

/**
 * Takes in what an earlier version kept in the browser's `settings` once they are read, and applies each change the person makes in the package at once, as a change in the
 * browser's own settings does. The carry notifies nobody: a value that moves starts nothing.
 */
export function watchNodeSettings (settings: { readonly get: (key: SettingKey) => unknown, readonly reset: (key: SettingKey) => void }, effects: NodeSettingEffects): void {
  current.carryEarlier({ get: (key) => settings.get(key as SettingKey), reset: (key) => { settings.reset(key as SettingKey) } })
  current.onChange((setting) => {
    if (setting !== 'lookupService') effects.publishingChanged()
    if (setting === 'announce') effects.portChanged()
    effects.nodeChanged(setting)
  })
}
