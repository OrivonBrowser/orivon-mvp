// A tab as `chrome.tabs` describes it, and the copy of it an extension is allowed to see. Details are kept whole and
// stripped on the way out, so what one extension may not see never changes what another is given.
import type { Extension, WebContents } from 'electron'
import { committedUrl } from '../committed-url.js'
import { extensionPolicy } from '../policy.js'
import type { PlatformCore, TabDetails, TabDetailsSource } from '../types.js'

export interface TabDetailsStore extends TabDetailsSource {
  /** Reads the tab afresh, without keeping the result. */
  readonly build: (tab: WebContents) => TabDetails
  readonly keep: (tab: WebContents, details: TabDetails) => void
  readonly drop: (tabId: number) => void
  /** Flips `active` on what is kept of the tabs of one window. */
  readonly setFront: (windowId: number, tabId: number | undefined) => void
  readonly kept: (tabId: number) => TabDetails | undefined
  /** The icon the page declared; undefined forgets it. */
  readonly setIcon: (tab: WebContents, url: string | undefined) => void
  readonly iconOrigin: (tab: WebContents) => string | undefined
}

const NONE: TabDetails = {
  id: -1, windowId: -1, index: -1, groupId: -1, active: false, highlighted: false, selected: true, pinned: false,
  incognito: false, discarded: false, frozen: false, autoDiscardable: true
}

export function originOf (url: string | undefined): string | undefined {
  return url !== undefined && URL.canParse(url) ? new URL(url).origin : undefined
}

/** What a filter or a listener may hold: its own copy. */
export function copyOf (details: TabDetails): TabDetails {
  return details.mutedInfo === undefined ? { ...details } : { ...details, mutedInfo: { ...details.mutedInfo } }
}

export function createTabDetails (core: PlatformCore): TabDetailsStore {
  const cache = new Map<number, TabDetails>()
  const icons = new WeakMap<WebContents, { url: string, origin: string | undefined }>()

  const build = (tab: WebContents): TabDetails => {
    if (tab.isDestroyed()) return { ...NONE }
    const window = core.record.windowOf(tab)
    const live = window !== undefined && !window.isDestroyed() ? window : undefined
    const [width = 0, height = 0] = live?.getSize() ?? []
    const loading = tab.isLoading()
    const next = tab.getURL()
    const url = committedUrl(tab) ?? next
    const details: TabDetails = {
      ...NONE,
      id: tab.id,
      windowId: live?.id ?? -1,
      active: live !== undefined && core.record.frontTab(live) === tab,
      url,
      title: tab.getTitle(),
      status: loading ? 'loading' : 'complete',
      audible: tab.isCurrentlyAudible(),
      mutedInfo: { muted: tab.audioMuted },
      width,
      height
    }
    if (loading && next !== '' && next !== url) details.pendingUrl = next
    const icon = icons.get(tab)
    if (icon !== undefined) details.favIconUrl = icon.url
    try {
      core.host.assignTabDetails?.(details, tab)
    } catch (error) {
      console.error('[extensions] the shell could not complete a tab:', error)
    }
    return details
  }

  const may = (extension: Extension, url: string | undefined, tabId: number): boolean => {
    try {
      return extensionPolicy().maySeeTab(extension.manifest, url, extension.id, tabId) === true
    } catch {
      return false
    }
  }

  const seenBy = (extension: Extension, details: TabDetails): TabDetails => {
    const copy = copyOf(details)
    const tabId = details.id ?? -1
    if (!may(extension, details.url, tabId)) {
      delete copy.url
      delete copy.title
      delete copy.favIconUrl
    }
    if (details.pendingUrl !== undefined && !may(extension, details.pendingUrl, tabId)) delete copy.pendingUrl
    return copy
  }

  const cached = (tab: WebContents): TabDetails | undefined => tab.isDestroyed() ? undefined : cache.get(tab.id)

  return {
    build,
    cached,
    seenBy,
    read: (tab) => cached(tab) ?? build(tab),
    asInvoked: (extension, tab) => {
      const details = cached(tab)
      if (details === undefined) return undefined
      const seen = seenBy(extension, details)
      const permissions: unknown = (extension.manifest as { permissions?: unknown } | undefined)?.permissions
      if (!Array.isArray(permissions) || !permissions.includes('activeTab') || !/^https?:/i.test(details.url ?? '')) return seen
      const { url, title, favIconUrl } = details
      if (url !== undefined) seen.url = url
      if (title !== undefined) seen.title = title
      if (favIconUrl !== undefined) seen.favIconUrl = favIconUrl
      return seen
    },
    keep: (tab, details) => { if (!tab.isDestroyed()) cache.set(tab.id, details) },
    drop: (tabId) => { cache.delete(tabId) },
    kept: (tabId) => cache.get(tabId),
    setFront: (windowId, tabId) => {
      for (const details of cache.values()) if (details.windowId === windowId) details.active = details.id === tabId
    },
    setIcon: (tab, url) => {
      if (url === undefined) icons.delete(tab)
      else icons.set(tab, { url, origin: originOf(committedUrl(tab) ?? tab.getURL()) })
    },
    iconOrigin: (tab) => icons.get(tab)?.origin
  }
}
