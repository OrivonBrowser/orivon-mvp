// Which requests a Web3 Score provider's block list cancels, and how many it cancelled for each page. Pure over what the gate
// (../sessions/score-filter-gate.ts) hands it from Electron's request details, so it runs under plain vitest.
import type { FilterMatcher } from '../../trust/score-filters.js'

/** What of a request the decision reads. */
export interface FilterRequest {
  readonly url: string
  /** Electron's `resourceType`. */
  readonly resourceType: string
  /** The origin that issued the request, when the browser did not start it itself. */
  readonly initiatorOrigin?: string | undefined
  /** Whether a tab's page is behind the request. A service worker's has none, and neither has a fetch the browser makes for itself. */
  readonly fromPage: boolean
}

const WEB_ADDRESS = /^(?:https?|wss?):\/\//i
const WEBSITE_ORIGIN = /^https?:\/\//i

/**
 * Whether `request` is cancelled by the block lists behind `matcher`. Never the page itself, so a site stays reachable whatever
 * a list says; never a request the browser makes for itself (a provider's own files, an update check), which no page and no
 * website started (a website's service worker has no page behind it and is judged by its initiator); never a request an extension makes, which the person asked for by installing it.
 */
export function blockedByLists (request: FilterRequest, matcher: FilterMatcher): boolean {
  if (request.resourceType === 'mainFrame') return false
  if (!request.fromPage && !WEBSITE_ORIGIN.test(request.initiatorOrigin ?? '')) return false
  if (request.initiatorOrigin?.startsWith('chrome-extension://') === true) return false
  return WEB_ADDRESS.test(request.url) && matcher(request.url) !== undefined
}

export interface BlockCounts {
  /** Counts one more cancelled request for `page`. */
  readonly add: (page: object) => void
  /** How many requests of the document `page` shows now were cancelled; 0 for a page that is not known. */
  readonly of: (page: object | undefined) => number
  /** The page began another document: its count starts again. */
  readonly reset: (page: object) => void
}

export function createBlockCounts (): BlockCounts {
  const counts = new WeakMap<object, number>()
  return {
    add: (page) => { counts.set(page, (counts.get(page) ?? 0) + 1) },
    of: (page) => page === undefined ? 0 : counts.get(page) ?? 0,
    reset: (page) => { counts.delete(page) }
  }
}

/** What the block lists cancelled for each tab's document, read by the site info. */
export const scoreFilterBlocks: BlockCounts = createBlockCounts()
