// What outlives a run of the node the person named, besides its token: which node publishes and the address they gave. A small file in the profile
// folder, read once when the browser starts; a private session writes none. The address is an origin and nothing else, so it holds no key.

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../../../../broker/adapters/atomic-write.js'
import type { NodeKind } from '../../../publisher/ports.js'

export interface OwnNodeSetting {
  readonly chosen: NodeKind
  /** The address as `address.ts` keeps it, or undefined while none is named. */
  readonly url: string | undefined
}

export interface OwnNodeStore {
  read: () => OwnNodeSetting
  /** Keeps `next`. Rejects when the file could not be written, and the setting is then as it was. */
  write: (next: OwnNodeSetting) => Promise<void>
}

const FILE_VERSION = 1
export const NO_NODE: OwnNodeSetting = { chosen: 'builtin', url: undefined }

function load (path: string | undefined): OwnNodeSetting {
  if (path === undefined || !existsSync(path)) return NO_NODE
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, chosen?: unknown, url?: unknown } | null
    if (typeof parsed !== 'object' || parsed === null || parsed.version !== FILE_VERSION) return NO_NODE
    return { chosen: parsed.chosen === 'own' ? 'own' : 'builtin', url: typeof parsed.url === 'string' ? parsed.url : undefined }
  } catch {
    return NO_NODE
  }
}

/** The store over the file at `path`, or over memory alone when there is none. */
export function createOwnNodeStore (path: string | undefined): OwnNodeStore {
  let current = load(path)
  let writing: Promise<unknown> = Promise.resolve()
  return {
    read: () => current,
    async write (next) {
      if (path !== undefined) {
        const file = path
        const done = writing.then(() => {
          mkdirSync(dirname(file), { recursive: true })
          writeFileAtomic(file, JSON.stringify({ version: FILE_VERSION, chosen: next.chosen, ...(next.url === undefined ? {} : { url: next.url }) }), 0o600)
        })
        writing = done.catch(() => undefined)
        await done
      }
      current = next
    }
  }
}
