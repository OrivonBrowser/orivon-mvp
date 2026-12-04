// The Worker that holds the node's files: it answers the page's file requests from the origin's private file system (`opfs-backend.ts`). It is the one place
// those files are touched, and the only script the node's page starts besides itself.
import type { FileBackend } from './backend.js'
import { createOpfsBackend } from './opfs-backend.js'
import type { DirectoryEntry } from './opfs-backend.js'
import { serveBackend } from './rpc.js'
import type { PortLike } from './rpc.js'

const scope = self as unknown as PortLike & { navigator: { storage: { getDirectory: () => Promise<DirectoryEntry> } } }
const backend = scope.navigator.storage.getDirectory().then(createOpfsBackend)
// Requests that arrive while the directory is being opened wait for it.
const lazy: FileBackend = {
  open: async (path, mode) => await (await backend).open(path, mode),
  stat: async (path) => await (await backend).stat(path),
  readdir: async (path) => await (await backend).readdir(path),
  mkdir: async (path, recursive) => { await (await backend).mkdir(path, recursive) },
  remove: async (path, recursive) => { await (await backend).remove(path, recursive) },
  rename: async (from, to) => { await (await backend).rename(from, to) }
}
serveBackend(lazy, scope)
