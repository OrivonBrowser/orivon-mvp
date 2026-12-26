// The filters of `tabs.query`. They read the copy the asking extension may see, so a hidden field never matches.
import type { TabDetails } from '../types.js'
import { wildcardMatches } from '../wildcard.js'
import { urlPatternMatches } from './url-match.js'

const EQUAL = ['active', 'pinned', 'audible', 'highlighted', 'discarded', 'autoDiscardable', 'frozen', 'groupId', 'status'] as const

export interface WindowScope {
  /** The window of the asking page, and the one last focused; -1 for none. */
  readonly currentWindowId: number
  readonly lastFocusedWindowId: number
}

export function matchesQuery (seen: TabDetails, query: Readonly<Record<string, unknown>>, scope: WindowScope): boolean {
  const given = (key: string): unknown => query[key] ?? undefined
  for (const key of EQUAL) if (given(key) !== undefined && seen[key] !== given(key)) return false
  if (given('muted') !== undefined && seen.mutedInfo?.muted !== given('muted')) return false
  for (const [key, id] of [['currentWindow', scope.currentWindowId], ['lastFocusedWindow', scope.lastFocusedWindowId]] as const) {
    const wanted = given(key)
    if (wanted !== undefined && (id !== -1 && seen.windowId === id) !== wanted) return false
  }
  const windowId = given('windowId')
  if (windowId !== undefined && seen.windowId !== (windowId === -2 ? scope.currentWindowId : windowId)) return false
  const title = given('title')
  if (title !== undefined && (typeof title !== 'string' || seen.title === undefined || !wildcardMatches(title, seen.title))) return false
  const url = given('url')
  if (url === undefined) return true
  const patterns = (Array.isArray(url) ? url : [url]).filter((pattern): pattern is string => typeof pattern === 'string')
  const addresses = [seen.url, seen.pendingUrl].filter((address): address is string => address !== undefined)
  return patterns.some((pattern) => addresses.some((address) => urlPatternMatches(pattern, address)))
}
