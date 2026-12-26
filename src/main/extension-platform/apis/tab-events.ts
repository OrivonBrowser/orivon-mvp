// The `tabs.*` events: what the record tells, and what a tab's own page does. Each is sent once, whole; the event filter
// strips it for each listener.
import type { BaseWindow, WebContents } from 'electron'
import type { PlatformCore, TabDetails } from '../types.js'
import { copyOf, originOf, type TabDetailsStore } from './tab-details.js'

const UPDATE_EVENTS = [
  'page-title-updated', 'did-start-loading', 'did-stop-loading', 'media-started-playing', 'media-paused',
  'did-start-navigation', 'did-redirect-navigation', 'did-navigate-in-page', 'tab-updated'
] as const

const COMPARED = ['audible', 'autoDiscardable', 'discarded', 'favIconUrl', 'frozen', 'groupId', 'pinned', 'status', 'title', 'url'] as const

/** What differs between two looks at a tab, with the new values; undefined when nothing does. */
export function changesBetween (before: TabDetails, after: TabDetails): Record<string, unknown> | undefined {
  const changes: Record<string, unknown> = {}
  // A value that went away is not named: `changeInfo` never holds a field without one.
  for (const key of COMPARED) if (before[key] !== after[key] && after[key] !== undefined) changes[key] = after[key]
  if (before.mutedInfo?.muted !== after.mutedInfo?.muted) changes['mutedInfo'] = { ...after.mutedInfo }
  return Object.keys(changes).length === 0 ? undefined : changes
}

export interface TabEvents {
  /** Looks at the tab again and tells what changed. */
  readonly refresh: (tab: WebContents) => void
  /** The extension asked for this tab to go: tell at once, not when the page is gone. */
  readonly removalAsked: (tabId: number) => void
}

export function watchTabs (core: PlatformCore, details: TabDetailsStore): TabEvents {
  const { record, router } = core
  /** Tabs announced as created and not yet as removed. */
  const announced = new Map<number, WebContents>()
  /** Out of the record while their page lives on: told as removed once it is gone. */
  const leaving = new Map<number, { windowId: number, windowClosing: boolean }>()
  const asked = new Set<number>()
  const watched = new WeakSet<WebContents>()
  const dead = new WeakSet<WebContents>()

  const send = (event: string, ...args: unknown[]): void => { router.send(undefined, `tabs.${event}`, ...args) }

  const safely = (run: () => void): void => {
    try {
      run()
    } catch (error) {
      console.error('[extensions] a tab event failed:', error)
    }
  }

  const sendRemoved = (tabId: number, windowId: number, isWindowClosing: boolean): void => {
    if (!announced.delete(tabId)) return
    leaving.delete(tabId)
    asked.delete(tabId)
    details.drop(tabId)
    send('onRemoved', tabId, { windowId, isWindowClosing })
  }

  const refresh = (tab: WebContents): void => {
    if (dead.has(tab) || tab.isDestroyed()) return
    const before = details.kept(tab.id)
    if (before === undefined) return
    const after = details.build(tab)
    details.keep(tab, after)
    const changes = changesBetween(before, after)
    if (changes !== undefined) send('onUpdated', after.id, changes, copyOf(after))
  }

  const activated = (tabId: number, windowId: number): void => { send('onActivated', { tabId, windowId }) }

  const gone = (tab: WebContents, tabId: number): void => {
    dead.add(tab)
    const windowId = details.kept(tabId)?.windowId ?? -1
    try {
      record.remove(tab)
    } catch (error) {
      console.error('[extensions] could not forget a closed tab:', error)
    }
    const left = leaving.get(tabId)
    sendRemoved(tabId, left?.windowId ?? windowId, left?.windowClosing ?? false)
  }

  const watch = (tab: WebContents): void => {
    if (watched.has(tab)) return
    watched.add(tab)
    const tabId = tab.id
    const on = (event: string, run: (...args: any[]) => void): void => {
      tab.on(event as 'did-navigate', (...args: any[]) => { safely(() => { run(...args) }) })
    }
    for (const event of UPDATE_EVENTS) on(event, () => { refresh(tab) })
    on('did-navigate', (_event, url: string) => {
      // The icon of the page before is not the next site's to show, nor to be seen by who may see that site.
      const origin = details.iconOrigin(tab)
      if (origin !== undefined && origin !== originOf(url)) details.setIcon(tab, undefined)
      refresh(tab)
    })
    on('page-favicon-updated', (_event, icons: unknown) => {
      const first: unknown = Array.isArray(icons) ? icons[0] : undefined
      if (typeof first === 'string') details.setIcon(tab, first)
      refresh(tab)
    })
    on('destroyed', () => { gone(tab, tabId) })
  }

  record.on('tab-added', (tab: WebContents, window: BaseWindow) => {
    safely(() => {
      watch(tab)
      const tabId = tab.id
      const known = announced.has(tabId)
      announced.set(tabId, tab)
      leaving.delete(tabId)
      asked.delete(tabId)
      const now = details.build(tab)
      details.keep(tab, now)
      if (!known) send('onCreated', copyOf(now))
      if (!window.isDestroyed() && record.frontTab(window) === tab) activated(tabId, window.id)
    })
  })

  record.on('front-changed', (window: BaseWindow, tab: WebContents | undefined) => {
    safely(() => {
      if (window.isDestroyed()) return
      const tabId = tab === undefined || tab.isDestroyed() ? undefined : tab.id
      details.setFront(window.id, tabId)
      // A tab just added or moved is announced after its own event, once what is kept of it names this window.
      if (tabId !== undefined && details.kept(tabId)?.windowId === window.id) activated(tabId, window.id)
    })
  })

  record.on('tab-moved', (tab: WebContents, from: { readonly id: number }, to: BaseWindow) => {
    safely(() => {
      if (tab.isDestroyed() || to.isDestroyed() || details.kept(tab.id) === undefined) return
      details.keep(tab, details.build(tab))
      send('onDetached', tab.id, { oldWindowId: from.id, oldPosition: 0 })
      send('onAttached', tab.id, { newWindowId: to.id, newPosition: 0 })
      if (record.frontTab(to) === tab) activated(tab.id, to.id)
    })
  })

  record.on('tab-removed', (tabId: number, windowId: number, windowClosing: boolean) => {
    safely(() => {
      const tab = announced.get(tabId)
      if (tab === undefined) return
      details.drop(tabId)
      if (asked.has(tabId) || dead.has(tab) || tab.isDestroyed()) sendRemoved(tabId, windowId, windowClosing)
      else leaving.set(tabId, { windowId, windowClosing })
    })
  })

  return { refresh, removalAsked: (tabId) => { asked.add(tabId) } }
}
