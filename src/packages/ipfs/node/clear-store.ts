// What the node's page does when the browser says every space is retired because the person cleared cached data (`onForget`'s `cleared`): the node is stopped, its block and pin store is deleted with what
// SQLite keeps beside it, and the node may run again on an empty store. Everything the node fetched or kept for any site under any stamp is in that store, so none of it is left for a reader of the
// profile to find, whether or not the page listed the space. The keys of a node that publishes are beside the store and are not part of it: a lasting address survives, as it does at a clear of cached data.
import type { WasiFs } from '@orivon/shim/wasi/context.js'
import { DATABASE_FILE } from './config.js'
import type { NodeLifecycle } from './lifecycle.js'

/** Whether `name` in the node's directory is the block and pin store: its database, and the journal, write-ahead log and lock SQLite keeps beside it. The keys file is none of it. */
export const inStore = (name: string): boolean => name === DATABASE_FILE || name.startsWith(`${DATABASE_FILE}-`) || name.startsWith(`${DATABASE_FILE}.`)

export interface EmptyStoreDeps {
  readonly lifecycle: Pick<NodeLifecycle, 'whileStopped'>
  readonly fs: Pick<WasiFs, 'readdir' | 'rm'>
}

/** Stops the node, deletes its store, and lets the node start again; rejects when a file of the store could not be deleted, so the browser keeps owing the clear. */
export async function emptyStore (deps: EmptyStoreDeps): Promise<void> {
  await deps.lifecycle.whileStopped(async () => {
    for (const name of await deps.fs.readdir('.')) {
      if (!inStore(name)) continue
      try {
        await deps.fs.rm(name, { recursive: true })
      } catch (error) {
        // A file that is gone is what the clear is for.
        if ((error as { code?: unknown } | null)?.code !== 'notFound') throw error
      }
    }
  })
}
