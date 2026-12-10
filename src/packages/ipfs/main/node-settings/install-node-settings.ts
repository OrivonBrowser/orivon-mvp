// Puts the node's settings into this process: kept in a file of the profile's folder, apart from the browser's own settings file, and in memory only with no folder. The file is in the
// folder core copies into a private session (`package-preferences/`), so a private session starts from what the profile holds, and what it changes is kept in its own copy of the file, in
// its own directory, so a private session started from that window starts from it as it starts from the settings. A private session writes the file only in a directory made as a private
// session's is, never the profile's. Tied to Electron only through the folder it is given.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../../../broker/adapters/atomic-write.js'
import { PACKAGE_PREFERENCES_DIR } from '../../../../main/launch/package-preferences.js'
import { privateDirAt } from '../../../../main/launch/private-session.js'
import { NODE_SETTINGS_FILE } from '../../node-settings-file.js'
import { createNodeSettings } from './node-settings.js'
import type { EarlierSetting, InstalledNodeSettings, NodeSettingsFile } from './node-settings.js'

export { NODE_SETTINGS_FILE }

export interface NodeSettingsInputs {
  /** The profile's folder, or in a private session its own directory; without it, or in a private session handed a directory that is not one made for it, the values last for the run. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** The temp folder a private session's directory is made in, the system's by default. */
  readonly tmp?: string
  readonly log?: (line: string) => void
  /** What the browser's settings file still holds of an earlier version's settings, read only: a value the page has not taken yet is answered from it, in a private session as well, which never moves it. */
  readonly earlier?: EarlierSetting
}

function fileIn (folder: string): NodeSettingsFile {
  const path = join(folder, PACKAGE_PREFERENCES_DIR, NODE_SETTINGS_FILE)
  return {
    read: () => {
      try {
        return readFileSync(path, 'utf8')
      } catch {
        return undefined
      }
    },
    write: (text) => {
      try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
        writeFileAtomic(path, text)
        return true
      } catch {
        return false
      }
    }
  }
}

/** Makes the package's settings and gives core's readers the way to them. */
export function installNodeSettings ({ folder, isPrivate, tmp, log = (line) => { console.log(line) }, earlier }: NodeSettingsInputs): InstalledNodeSettings {
  // A private session's folder is its own directory, deleted when it ends: the file there is its copy of the profile's, and its changes go into that copy. The directory is judged by what is on disk and
  // written as the path that was judged. Handed any other folder it keeps them in memory, started from what the folder holds, so nothing it holds can reach a profile.
  const own = isPrivate && folder !== undefined ? privateDirAt(folder, tmp) : undefined
  const file = folder === undefined ? undefined : fileIn(own ?? folder)
  const settings = !isPrivate || own !== undefined ? createNodeSettings(file, log, undefined, earlier) : createNodeSettings(undefined, log, file?.read(), earlier)
  return settings
}
