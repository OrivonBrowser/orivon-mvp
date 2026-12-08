// The port chosen for this profile's node, kept in the page's own storage so that a router the person forwards by hand keeps pointing at it. A value this build cannot
// read is read as no port, and the next one chosen is written over it.
import type { PortStore } from './publish-port.js'

/** The storage key the page keeps the port under. */
export const PUBLISH_PORT_KEY = 'ipfs-publish-port'
const VERSION = 1
/** The value is a version and one number; a value past this is not one this build wrote. */
const MAX_CHARS = 1024

/** The part of `Storage` the store uses. */
export type PortStorage = Pick<Storage, 'getItem' | 'setItem'>

export function portStoreIn (storage: PortStorage): PortStore {
  return {
    read: () => {
      try {
        const text = storage.getItem(PUBLISH_PORT_KEY)
        if (text === null || text.length > MAX_CHARS) return undefined
        const parsed: unknown = JSON.parse(text)
        const { version, port } = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>
        return version === VERSION && typeof port === 'number' ? port : undefined
      } catch {
        return undefined
      }
    },
    write: (port) => { storage.setItem(PUBLISH_PORT_KEY, JSON.stringify({ version: VERSION, port })) }
  }
}
