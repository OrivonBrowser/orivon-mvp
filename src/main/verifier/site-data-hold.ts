// What a site keeps in this browser (cookies, local storage, IndexedDB, caches), for the stamp that tells the verifier host the plain
// http row nothing can check is to be offered, not fetched from (partition-stamp.ts). The stamp cannot wait for a slow read: the answer
// is kept for a short while, a page load waits for one at most a moment, and a site that cannot be read in time is taken as keeping data.
// No `electron` import: the read comes in.

/** How long an answer stands before the next request of the site reads again. */
export const FRESH_MS = 15_000

/** How long a request waits for a read; a site not read in this time is stamped as keeping data until the read ends. */
export const PROBE_WAIT_MS = 3_000

const MAX_SITES = 256

export interface SiteDataHoldDeps {
  /** Whether the site's storage holds anything. */
  readonly probe: (origin: string) => Promise<boolean>
  readonly now?: () => number
  readonly max?: number
}

export interface SiteDataHold {
  /** What the last read found for `origin`; false for a site not read. */
  readonly keeps: (origin: string) => boolean
  /** Reads the site's storage unless an answer is fresh, and waits for it for at most `PROBE_WAIT_MS`; a read that has run longer than that is not waited for again. Never rejects. */
  readonly refresh: (origin: string) => Promise<void>
  readonly forgetAll: () => void
}

export function createSiteDataHold (deps: SiteDataHoldDeps): SiteDataHold {
  const now = deps.now ?? Date.now
  const max = deps.max ?? MAX_SITES
  const answers = new Map<string, { readonly keeps: boolean, readonly at: number }>()
  const reading = new Map<string, { readonly promise: Promise<void>, readonly since: number }>()

  const record = (origin: string, keeps: boolean): void => {
    answers.delete(origin)
    answers.set(origin, { keeps, at: now() })
    if (answers.size > max) answers.delete(answers.keys().next().value as string)
  }

  function read (origin: string): Promise<void> {
    const started = deps.probe(origin).then((keeps) => keeps, (error: unknown) => {
      console.error(`[verifier] could not read what ${origin} keeps in this browser; it is taken as keeping data:`, error)
      return true
    }).then((keeps) => {
      record(origin, keeps)
      reading.delete(origin)
    })
    reading.set(origin, { promise: started, since: now() })
    return started
  }

  return {
    keeps: (origin) => answers.get(origin)?.keeps ?? false,
    refresh: async (origin) => {
      const last = answers.get(origin)
      if (last !== undefined && now() - last.at < FRESH_MS) return
      const pending = reading.get(origin)
      if (pending !== undefined && now() - pending.since >= PROBE_WAIT_MS) {
        record(origin, true)
        return
      }
      const started = pending?.promise ?? read(origin)
      let timer: ReturnType<typeof setTimeout> | undefined
      const gaveUp = new Promise<void>((resolve) => { timer = setTimeout(resolve, PROBE_WAIT_MS) })
      await Promise.race([started, gaveUp])
      clearTimeout(timer)
      if (reading.has(origin)) record(origin, true)
    },
    forgetAll: () => { answers.clear() }
  }
}
