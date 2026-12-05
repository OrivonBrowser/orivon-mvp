// The page loads main has in flight: the requests it stamped for a page's origin on a route (`partition-stamp.ts`), and the mounts it asked the verifier host for itself (`verifier-requests.ts`), each
// until it ends. The host asks main to stamp a mount for the origin of the page being loaded (`mount-check.ts`), and holds the salt that makes the key a mount carries, so the key alone does not prove
// that origin is loading: main stamps a mount that names an origin only for one it has a load in flight for, on the route that load travels. A host that names an origin nobody is loading is denied.
// What is left: the host answers the requests main stamps, so it can hold one open and spend that open site's share through a mount that names that origin. A mount that names no origin is a code read's, is not asked
// about here, and is handed the partition it carries, which the host can make as a stamp of any principal's space (`mount-check.ts`). Durable: no Electron.

import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'

/** The pages (an origin on a route) held at once; past it a request for another page is not recorded and its mount is denied. Tabs and page fetches are far fewer. */
export const MAX_LOAD_PAGES = 4096
/** The requests held at once, the oldest ended first past it: ending one only takes a permission away. */
export const MAX_LOAD_REQUESTS = 8192
/** How long after its last request a page counts as loading when no request reported its end, so a count that was never ended cannot hold a permission for ever (*provisional*: past a mount's own ceiling). */
export const LOAD_TTL_MS = 10 * 60_000

interface Page {
  count: number
  at: number
}

export interface LoadsInFlight {
  /** Notes that request `request` for the page at `origin` on `route` began: until `end` of the same request, a mount for that origin on that route may be stamped. Notes nothing past `MAX_LOAD_PAGES`. */
  readonly begin: (request: string, origin: string, route: FetchRoute) => void
  /** Notes that the request ended (completed, failed or was cancelled). A request not noted is nothing. */
  readonly end: (request: string) => void
  /** Whether a request for the page at `origin` on `route` is in flight. */
  readonly has: (origin: string, route: FetchRoute) => boolean
  /** What a report may say: counts only. */
  readonly reading: () => { readonly pages: number, readonly requests: number, readonly refused: number }
}

const pageKey = (origin: string, route: FetchRoute): string => `${route}\n${origin}`

export function createLoadsInFlight (now: () => number = Date.now, log?: (line: string) => void): LoadsInFlight {
  const pages = new Map<string, Page>()
  const requests = new Map<string, string>()
  let refused = 0

  const end = (request: string): void => {
    const key = requests.get(request)
    if (key === undefined) return
    requests.delete(request)
    const page = pages.get(key)
    if (page === undefined) return
    if (--page.count <= 0) pages.delete(key)
  }

  return {
    begin (request, origin, route) {
      if (requests.has(request)) return
      const key = pageKey(origin, route)
      let page = pages.get(key)
      if (page === undefined) {
        if (pages.size >= MAX_LOAD_PAGES) {
          for (const [held, each] of pages) if (now() - each.at >= LOAD_TTL_MS) pages.delete(held)
        }
        if (pages.size >= MAX_LOAD_PAGES) {
          // Nothing is let in to make room: a page main cannot hold is a page whose mounts are denied.
          if (refused++ === 0) log?.(`[verifier] ${String(pages.size)} pages are loading at once, as many as main notes: the next page's loads are refused until one ends`)
          return
        }
        page = { count: 0, at: now() }
        pages.set(key, page)
      }
      if (requests.size >= MAX_LOAD_REQUESTS) end(requests.keys().next().value as string)
      requests.set(request, key)
      page.count += 1
      page.at = now()
    },
    end,
    has (origin, route) {
      const key = pageKey(origin, route)
      const page = pages.get(key)
      if (page === undefined) return false
      if (now() - page.at >= LOAD_TTL_MS) {
        pages.delete(key)
        return false
      }
      return page.count > 0
    },
    reading: () => ({ pages: pages.size, requests: requests.size, refused })
  }
}

/** The page loads this process has in flight. */
export const loadsInFlight: LoadsInFlight = createLoadsInFlight(Date.now, (line) => { console.warn(line) })
