// Puts the node's settings into this process: kept in a file of the profile's folder, apart from the browser's own settings file, and in memory only in a private session
// or with no folder. The file is in the folder core copies into a private session (`package-preferences/`), so a private session reads what the profile holds and writes nothing:
// its changes last for the run. Tied to Electron only through the folder it is given.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../../../broker/adapters/atomic-write.js'
import { setNodeSettings } from '../../../../main/announce/node-settings-hook.js'
import { PACKAGE_PREFERENCES_DIR } from '../../../../main/launch/package-preferences.js'
import { createNodeSettings } from './node-settings.js'
import type { InstalledNodeSettings, NodeSettingsFile } from './node-settings.js'

export const NODE_SETTINGS_FILE = 'ipfs-node-settings.json'

export interface NodeSettingsInputs {
  /** The profile's folder; without it, and in a private session, the values last for the run. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  readonly log?: (line: string) => void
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
export function installNodeSettings ({ folder, isPrivate, log = (line) => { console.log(line) } }: NodeSettingsInputs): InstalledNodeSettings {
  const held = folder === undefined ? undefined : fileIn(folder)
  // A private session reads the copy of the profile's file once and keeps its own changes in memory; it hands no file over, so nothing is written.
  const settings = isPrivate ? createNodeSettings(undefined, log, held?.read()) : createNodeSettings(held, log)
  setNodeSettings(settings)
  return settings
}
