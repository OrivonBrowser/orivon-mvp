// A website's service workers do not outlive the source the person chose for it: a worker an unchecked server registered
// would otherwise keep answering the site's pages, from its own cache, after the person moved the site to a checked one.
// An allowed app that runs where websites run keeps its own: only a script the shell served can be registered there
// (`../sessions/app-workers.ts`), and what a worker does not answer reaches the host, which holds a source it cannot check.

type WorkerStorage = 'serviceworkers' | 'cachestorage'

/** The part of an Electron session that takes a site's stored data off. */
export interface StorageClearer {
  readonly clearStorageData: (options: { origin: string, storages: WorkerStorage[] }) => Promise<void>
}

export interface ChoiceWorkers {
  /** Starts taking `origin`'s service workers and their caches off every session, unless the origin keeps them; a failure on one session is logged and leaves the others. */
  readonly drop: (origin: string) => void
  /** Resolves once every drop started for `origin` has ended; at once when none is under way. */
  readonly settled: (origin: string) => Promise<void>
}

/** `keeps` says the origin's workers are an allowed app's (`../sessions/app-workers.ts`), which a change of source leaves in place. */
export function createChoiceWorkers (sessions: () => readonly StorageClearer[], keeps: (origin: string) => boolean = () => false): ChoiceWorkers {
  const underWay = new Map<string, Promise<void>>()
  return {
    drop (origin) {
      if (keeps(origin)) return
      const clear = async (target: StorageClearer): Promise<void> => {
        try {
          await target.clearStorageData({ origin, storages: ['serviceworkers', 'cachestorage'] })
        } catch (error) {
          console.error('[verifier] a site\'s service workers could not be taken off:', origin, error)
        }
      }
      const earlier = underWay.get(origin) ?? Promise.resolve()
      const dropped: Promise<void> = Promise.all([earlier, ...sessions().map(clear)]).then(() => {
        if (underWay.get(origin) === dropped) underWay.delete(origin)
      })
      underWay.set(origin, dropped)
    },
    settled: async (origin) => { await underWay.get(origin) }
  }
}
