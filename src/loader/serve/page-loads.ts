// The page loads the shell saw start, kept for the one request each will make. A page load is told from a file the
// page asked for by what the shell saw in the tab (a navigation of its main frame), never by headers: protocol.handle
// hands the handler no fetch metadata, and the headers it does see are ones a page can set on its own `fetch()`.

/** How long a noted load waits for its request. The request follows the start of the navigation at once; a load that never makes one lapses. */
const WAIT_MS = 10_000
/** How many loads are kept at once, the oldest forgotten first. */
const MAX_NOTED = 256

export interface PageLoads {
  /** A main-frame navigation to `url` started. */
  note (url: string): void
  /** True once for each load noted for `url` that has not lapsed: the request that claims it is that load's. */
  take (url: string): boolean
}

/** The address a request names: a fragment is not sent, and an address that is not one stands for nothing. */
function keyOf (url: string): string | undefined {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    return parsed.href
  } catch {
    return undefined
  }
}

export function createPageLoads (now: () => number = Date.now, waitMs: number = WAIT_MS, max: number = MAX_NOTED): PageLoads {
  let noted: Array<{ readonly key: string, readonly until: number }> = []
  const lapse = (): void => {
    const present = now()
    noted = noted.filter(({ until }) => until > present)
  }
  return {
    note (url) {
      const key = keyOf(url)
      if (key === undefined) return
      lapse()
      noted.push({ key, until: now() + waitMs })
      if (noted.length > max) noted = noted.slice(noted.length - max)
    },
    take (url) {
      const key = keyOf(url)
      if (key === undefined) return false
      lapse()
      const found = noted.findIndex((load) => load.key === key)
      if (found === -1) return false
      noted.splice(found, 1)
      return true
    }
  }
}

/** The loads of this run: the Electron half notes them and the live handler of each app claims them. */
export const pageLoads: PageLoads = createPageLoads()
