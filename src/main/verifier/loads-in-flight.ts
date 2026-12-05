// The page loads main has in flight: the requests it stamped for a page's origin on a route (`partition-stamp.ts`), and the mounts it asked the verifier host for itself (`verifier-requests.ts`), each
// until it ends. The host asks main to stamp a mount for the origin of the page being loaded (`mount-check.ts`), and holds the salt that makes the key a mount carries, so the key alone does not prove
// that origin is loading: main stamps a mount that names an origin only for one it has a load in flight for, on the route that load travels. A host that names an origin nobody is loading is denied.
// What is left: the host answers the requests main stamps, so it can hold one open and spend that open site's share through a mount that names that origin. A mount that names no origin is a code read's, is not asked
// about here, and is handed the partition it carries, which the host can make as a stamp of any principal's space (`mount-check.ts`). Durable: no Electron.

import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'

/** The pages (an origin on a route) held at once; past it a request for another page is not recorded and its mount is denied. Tabs and page fetches are far fewer. */
export const MAX_LOAD_PAGES = 4096
/** The requests held at once, past which the oldest request of the page that holds the most ends: ending one only takes a permission away, and the page that asked for the most is the one that pays. */
export const MAX_LOAD_REQUESTS = 8192
/** The requests one page holds at once, a thirty-second of what is held in all: past it the page's own oldest ends, so one page's requests never end another's (*provisional*: a page asks for a few dozen at once). */
export const MAX_PAGE_REQUESTS = MAX_LOAD_REQUESTS / 32
/** How long after its last request a page counts as loading when no request reported its end, so a count that was never ended cannot hold a permission for ever (*provisional*: past a mount's own ceiling). */
export const LOAD_TTL_MS = 10 * 60_000

interface Page {
  readonly key: string
  /** The page's requests in the order they began: the first is the oldest. */
  readonly requests: Set<string>
  at: number
}

export interface LoadsInFlight {
  /** Notes that request `request` for the page at `origin` on `route` began: until `end` of the same request, a mount for that origin on that route may be stamped. Notes nothing past `MAX_LOAD_PAGES`. */
  readonly begin: (request: string, origin: string, route: FetchRoute) => void
  /** Notes that the request ended (completed, failed, was cancelled or was redirected: every redirect ends the request, and the next stamp of the request notes it again under the partition that stamp names). A request not noted is nothing. */
  readonly end: (request: string) => void
  /** Whether a request for the page at `origin` on `route` is in flight. */
  readonly has: (origin: string, route: FetchRoute) => boolean
  /** What a report may say: counts only. */
  readonly reading: () => { readonly pages: number, readonly requests: number, readonly refused: number }
}

const pageKey = (origin: string, route: FetchRoute): string => `${route}\n${origin}`

export function createLoadsInFlight (now: () => number = Date.now, log?: (line: string) => void): LoadsInFlight {
  const pages = new Map<string, Page>()
  /** Each request with the page it was noted for: the page itself, not its key, so the end of a request that outlived its page's expiry reaches that page and never a newer one held under the same key. */
  const requests = new Map<string, Page>()
  let refused = 0

  const end = (request: string): void => {
    const page = requests.get(request)
    if (page === undefined) return
    requests.delete(request)
    page.requests.delete(request)
    if (page.requests.size === 0 && pages.get(page.key) === page) pages.delete(page.key)
  }

  /** Lets a page go with every request noted for it, as when no end was reported in time. */
  const drop = (page: Page): void => {
    if (pages.get(page.key) === page) pages.delete(page.key)
    for (const request of page.requests) requests.delete(request)
    page.requests.clear()
  }

  /** The oldest request of the page that holds the most (the earliest such page when several do), so a page with few requests never loses one to the pages that hold many. */
  const oldestOfBusiest = (): string => {
    let busiest: Page | undefined
    for (const page of pages.values()) if (busiest === undefined || page.requests.size > busiest.requests.size) busiest = page
    return (busiest?.requests.values().next().value ?? requests.keys().next().value) as string
  }

  return {
    begin (request, origin, route) {
      if (requests.has(request)) return
      const key = pageKey(origin, route)
      let page = pages.get(key)
      if (page !== undefined && now() - page.at >= LOAD_TTL_MS) {
        drop(page)
        page = undefined
      }
      if (page === undefined) {
        if (pages.size >= MAX_LOAD_PAGES) {
          for (const each of [...pages.values()]) if (now() - each.at >= LOAD_TTL_MS) drop(each)
        }
        if (pages.size >= MAX_LOAD_PAGES) {
          // Nothing is let in to make room: a page main cannot hold is a page whose mounts are denied.
          if (refused++ === 0) log?.(`[verifier] ${String(pages.size)} pages are loading at once, as many as main notes: the next page's loads are refused until one ends`)
          return
        }
        page = { key, requests: new Set(), at: now() }
        pages.set(key, page)
      }
      // A page past its own room lets its oldest request go, and no other page's.
      if (page.requests.size >= MAX_PAGE_REQUESTS) end(page.requests.values().next().value as string)
      if (requests.size >= MAX_LOAD_REQUESTS) end(oldestOfBusiest())
      // The request ended above may have been this page's only one, which let the page go.
      if (pages.get(key) !== page) pages.set(key, page)
      requests.set(request, page)
      page.requests.add(request)
      page.at = now()
    },
    end,
    has (origin, route) {
      const page = pages.get(pageKey(origin, route))
      if (page === undefined) return false
      if (now() - page.at >= LOAD_TTL_MS) {
        drop(page)
        return false
      }
      return page.requests.size > 0
    },
    reading: () => ({ pages: pages.size, requests: requests.size, refused })
  }
}

/** The page loads this process has in flight. */
export const loadsInFlight: LoadsInFlight = createLoadsInFlight(Date.now, (line) => { console.warn(line) })
