// Where the mirror reads its settings from: the proxy the start names when it names one (read once, as Chromium lets it outrank the
// computer's), else this computer's own, from the place Chromium looks for them (`settings-source.ts`). Tied to the operating system
// through the readers that start a program or open a file.

import type { SystemProxyConfig } from '../system-follow.js'
import { environmentReader } from './read-environment.js'
import { readKdeSettings } from './read-kde-files.js'
import { readGnomeSettings, readMacosSettings, readWindowsSettings } from './run-readers.js'
import { sourceOf } from './settings-source.js'
import type { SettingsSourceName, SystemSettings } from './settings-source.js'
import { settingsOfStart } from './start-settings.js'
import { wpadSource } from './discovery-sources.js'
import type { WpadSource } from './discovery-sources.js'

export interface SettingsReader {
  readonly source: SettingsSourceName
  readonly read: () => Promise<SystemSettings>
  /** Where this computer's own search for a proxy script looks, for settings that say to look for one: the same whichever settings are read. */
  readonly discover: WpadSource
}

/** The reader for a computer running `platform` with `env`, or for the proxy the start names, which no setting of the computer's outranks. `early` is the computer's read already started (`early-read.ts`), which the first pass then awaits. */
export function settingsReader (platform: string, env: Readonly<Record<string, string | undefined>>, start: SystemProxyConfig | undefined, early?: () => Promise<SystemSettings>): SettingsReader {
  if (start !== undefined) {
    const settings = settingsOfStart(start)
    return { source: 'start', read: async () => settings, discover: wpadSource(platform) }
  }
  const source = sourceOf(platform, env)
  return { source, discover: wpadSource(platform), read: early ?? (source === 'gnome' ? readGnomeSettings : source === 'kde' ? readKdeSettings : source === 'windows' ? readWindowsSettings : source === 'macos' ? readMacosSettings : environmentReader(env)) }
}
