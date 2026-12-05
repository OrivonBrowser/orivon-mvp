// Puts the node's settings into this process: kept in a file of the profile's folder, apart from the browser's own settings file, and in memory only in a private session
// or with no folder. Tied to Electron only through the folder it is given.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../../broker/adapters/atomic-write.js'
import { setNodeSettings } from '../../../../main/announce/node-settings-hook.js'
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
  const path = join(folder, NODE_SETTINGS_FILE)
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
  const settings = createNodeSettings(isPrivate || folder === undefined ? undefined : fileIn(folder), log)
  setNodeSettings(settings)
  return settings
}
