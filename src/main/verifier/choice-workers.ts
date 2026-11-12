// A website's service workers do not outlive the source the person chose for it: a worker an unchecked server registered
// would otherwise keep answering the site's pages, from its own cache, after the person moved the site to a checked one.
// An allowed app that runs where websites run keeps its own: only a script the shell served can be registered there
// (`../sessions/app-workers.ts`), and what a worker does not answer reaches the host, which holds a source it cannot check. Once a
// file of a server nothing checked has reached the app's page, though, a worker that keeps what it fetches may hold it, and the
// workers and their caches go at the next change of source as a website's do (`../../loader/electron/unchecked-answers.ts`).

type WorkerStorage = 'serviceworkers' | 'cachestorage'

/** What is known of the files a mount nothing checked has sent a page of an origin, which a worker that keeps what it fetches may hold. */
export interface UncheckedAnswers {
  /** Whether one was answered since this was last asked for the origin; asking forgets it. */
  readonly take: (origin: string) => boolean
  /** Puts back what `take` forgot, because the workers could not be taken off. */
  readonly restore: (origin: string) => void
}

const NO_UNCHECKED_ANSWERS: UncheckedAnswers = { take: () => false, restore: () => {} }

/** The part of an Electron session that takes a site's stored data off. */
export interface StorageClearer {
  readonly clearStorageData: (options: { origin: string, storages: WorkerStorage[] }) => Promise<void>
}

export interface ChoiceWorkers {
  /** Starts taking `origin`'s service workers and their caches off every session, unless the origin keeps them and no file of a mount nothing checked reached its page since; a failure on one session is logged and leaves the others. */
  readonly drop: (origin: string) => void
  /** Resolves once every drop started for `origin` has ended; at once when none is under way. */
  readonly settled: (origin: string) => Promise<void>
}

/**
 * `keeps` says the origin's workers are an allowed app's (`../sessions/app-workers.ts`), which a change of source leaves in place
 * unless `unchecked` says a file of a mount nothing checked reached its page: a worker that keeps what it fetches may hold that
 * file, and would answer the site with it from the checked source.
 */
export function createChoiceWorkers (sessions: () => readonly StorageClearer[], keeps: (origin: string) => boolean = () => false, unchecked: UncheckedAnswers = NO_UNCHECKED_ANSWERS): ChoiceWorkers {
  const underWay = new Map<string, Promise<void>>()
  return {
    drop (origin) {
      // Asked first and always, so an answer that arrives while the workers go off is counted for the next change and not lost.
      const answeredUnchecked = unchecked.take(origin)
      if (keeps(origin) && !answeredUnchecked) return
      let failed = false
      const clear = async (target: StorageClearer): Promise<void> => {
        try {
          await target.clearStorageData({ origin, storages: ['serviceworkers', 'cachestorage'] })
        } catch (error) {
          failed = true
          console.error('[verifier] a site\'s service workers could not be taken off:', origin, error)
        }
      }
      const earlier = underWay.get(origin) ?? Promise.resolve()
      const dropped: Promise<void> = Promise.all([earlier, ...sessions().map(clear)]).then(() => {
        if (failed && answeredUnchecked) unchecked.restore(origin)
        if (underWay.get(origin) === dropped) underWay.delete(origin)
      })
      underWay.set(origin, dropped)
    },
    settled: async (origin) => { await underWay.get(origin) }
  }
}
