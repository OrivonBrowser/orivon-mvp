// An extension's first page can speak before the session lists the extension it belongs to: a short wait for it.
import type { Extension, Session } from 'electron'

export const EXTENSION_LOAD_WAIT_MS = 2000

export interface ExtensionLookup {
  /** The loaded extension of that id, if any. */
  readonly loaded: (extensionId: string) => Extension | undefined
  /** The same once it has loaded, or after the wait has run out. Everyone waiting for one id shares one wait. */
  readonly whenLoaded: (extensionId: string) => Promise<Extension | undefined>
}

export function createExtensionLookup (session: Session): ExtensionLookup {
  const waits = new Map<string, Promise<Extension | undefined>>()
  const loaded = (extensionId: string): Extension | undefined => session.extensions.getExtension(extensionId) ?? undefined

  const wait = async (extensionId: string): Promise<Extension | undefined> => {
    let done = (): void => {}
    const arrived = new Promise<void>((resolve) => { done = resolve })
    const listener = (_event: unknown, extension: Extension): void => { if (extension.id === extensionId) done() }
    session.extensions.on('extension-loaded', listener)
    const timer = setTimeout(done, EXTENSION_LOAD_WAIT_MS)
    try {
      await arrived
    } finally {
      clearTimeout(timer)
      session.extensions.removeListener('extension-loaded', listener)
      waits.delete(extensionId)
    }
    return loaded(extensionId)
  }

  return {
    loaded,
    whenLoaded: async (extensionId) => {
      const found = loaded(extensionId)
      if (found !== undefined) return found
      let pending = waits.get(extensionId)
      if (pending === undefined) waits.set(extensionId, pending = wait(extensionId))
      return await pending
    }
  }
}
