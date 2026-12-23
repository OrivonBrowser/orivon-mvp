// The level of privacy as the browser's side keeps it, in a file of `package-preferences/`, which core copies into a private session: the
// hidden page tells it, and a private window's page, whose storage starts empty, is lent it back. A private session writes only into its own
// copy, in a directory made as a private session's is, never the profile's.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { PACKAGE_PREFERENCES_DIR } from '../../../main/launch/package-preferences.js'
import { privateDirAt } from '../../../main/launch/private-session.js'
import { PREFERENCE_FILE, PRIVACY_KEY, isNymPrivacy } from '../settings.js'
import type { NymPrivacy } from '../settings.js'

export interface PreferenceInputs {
  /** The profile's folder, or in a private session its own directory; without it, or in a private session handed another folder, the level lasts for the run. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** The temp folder a private session's directory is made in, the system's by default. */
  readonly tmp?: string
  readonly log?: (line: string) => void
  /**
   * What the settings file still holds of an earlier version's choice, which the page takes at its first run and which then goes. Until that run there is no preference file, and a private window, whose page is lent no
   * setting, would start on the default in place of the level the person chose; its copy of the settings holds the choice.
   */
  readonly earlier?: () => unknown
}

export interface Preference {
  readonly read: () => NymPrivacy | undefined
  readonly keep: (level: unknown) => void
}

export function createPreference ({ folder, isPrivate, tmp, log = (line) => { console.log(line) }, earlier }: PreferenceInputs): Preference {
  const own = isPrivate && folder !== undefined ? privateDirAt(folder, tmp) : undefined
  const writable = folder === undefined ? undefined : isPrivate ? own : folder
  const from = own ?? folder
  const path = (root: string): string => join(root, PACKAGE_PREFERENCES_DIR, PREFERENCE_FILE)
  let held: NymPrivacy | undefined
  const levelOr = (value: unknown): NymPrivacy | undefined => isNymPrivacy(value) ? value : undefined
  const kept = (): NymPrivacy | undefined => {
    if (from === undefined) return undefined
    try {
      return levelOr((JSON.parse(readFileSync(path(from), 'utf8')) as Record<string, unknown> | null)?.[PRIVACY_KEY])
    } catch {
      return undefined
    }
  }
  return {
    read: () => held ?? kept() ?? levelOr(earlier?.()),
    keep: (level) => {
      if (!isNymPrivacy(level)) return
      held = level
      if (writable === undefined) return
      try {
        mkdirSync(dirname(path(writable)), { recursive: true, mode: 0o700 })
        writeFileAtomic(path(writable), JSON.stringify({ [PRIVACY_KEY]: level }))
      } catch {
        log('[nym] the level of privacy was not kept: the file could not be written')
      }
    }
  }
}
