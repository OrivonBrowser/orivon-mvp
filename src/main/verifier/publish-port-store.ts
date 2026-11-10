// The port chosen for this profile's node, kept in the profile folder so that a router the person forwards by hand keeps pointing at it. A file
// this build cannot read is read as no port, and the next one chosen is written over it.

import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { PortStore } from './publish-port.js'

export const PUBLISH_PORT_FILE = 'ipfs-publish-port.json'
const VERSION = 1
/** The file is a version and one number; a file past this is not one this build wrote. */
const MAX_BYTES = 1024

export function portStoreIn (folder: string): PortStore {
  const path = join(folder, PUBLISH_PORT_FILE)
  return {
    read: () => {
      try {
        if (statSync(path).size > MAX_BYTES) return undefined
        const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
        const { version, port } = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>
        return version === VERSION && typeof port === 'number' ? port : undefined
      } catch {
        return undefined
      }
    },
    write: (port) => {
      mkdirSync(folder, { recursive: true })
      writeFileAtomic(path, JSON.stringify({ version: VERSION, port }), 0o600)
    }
  }
}
