// What the routes and a report read of the tabs that carry a tunnel choice (ADR-0101), apart from setting one
// (`tab-tunnel-choice.ts`, which swaps a view). Electron-free: plain values and the registry's types.
import type { WebContents } from 'electron'
import { isPersistableOrigin, originFromUrl } from '../../broker/policy/origin.js'
import { keepSiteApart, siteProfileOf } from '../route/site-routes.js'
import { tunnelOfChoice } from '../route/tab-tunnel.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import type { BrowserTunnelTab } from '../permissions/site-info.js'
import { ADDRESSES } from '../../protocols/address.js'
import { isTunnelKind } from '../route/route-state.js'
import type { PageWay, TunnelKind } from '../route/route-state.js'
import type { WindowRegistry } from './window-registry.js'

/**
 * A tab with a choice committed `url` in a profile session: the website has storage there that no entry of its own records, so
 * it is recorded the way a switch does, and Settings lists it and Clear browsing data reaches the profile. Nothing for a tab with
 * no choice, whose websites are recorded by the switch that put them there, and nothing for an origin in the profile's memory
 * twin, which has no storage on disk to remove. A record that cannot be saved is logged, without the address, and never undoes
 * the navigation that committed.
 */
export function noteTabVisit (record: { readonly tunnelChoice?: TabTunnelChoice | undefined, readonly partition?: string | undefined }, url: string): void {
  if (record.tunnelChoice === undefined) return
  const profile = siteProfileOf(record.partition)
  const origin = originFromUrl(url)
  if (profile === undefined || origin === null || !isPersistableOrigin(origin)) return
  try {
    keepSiteApart(origin, profile)
  } catch (error) {
    console.error('[route] could not record that a website has storage in a profile:', error)
  }
}

/** What the routes need to know of one tab. */
export interface ShownTab {
  readonly choice: TabTunnelChoice | undefined
  readonly url: string
  readonly inflightUrl: string | undefined
}

/** Whether `tab` shows, or is loading, the website at `origin`. */
function showing (tab: ShownTab, origin: string): boolean {
  return originFromUrl(tab.url) === origin || (tab.inflightUrl !== undefined && originFromUrl(tab.inflightUrl) === origin)
}

/**
 * The choice of a tab that shows the website at `origin`, or is loading it: the first tab with a tunnel choice, and `direct` only when
 * no tab with a tunnel shows it, so two tabs never leave a read less tunnelled than one of them calls for. An installed app
 * (`isInstalledApp`) is none: it keeps its own session and route whatever the tab says.
 */
export function choiceShowing (tabs: Iterable<ShownTab>, origin: string, isInstalledApp: (origin: string) => boolean = () => false): TabTunnelChoice | undefined {
  if (isInstalledApp(origin)) return undefined
  let direct = false
  for (const tab of tabs) {
    if (tab.choice === undefined || !showing(tab, origin)) continue
    if (tab.choice !== 'direct') return tab.choice
    direct = true
  }
  return direct ? 'direct' : undefined
}

/** The tunnel a tab with a tunnel choice sends the website at `origin` through, when one shows it or is loading it (`choiceShowing`); none for `direct`. */
export function kindShowing (tabs: Iterable<ShownTab>, origin: string, isInstalledApp: (origin: string) => boolean = () => false): TunnelKind | undefined {
  return tunnelOfChoice(choiceShowing(tabs, origin, isInstalledApp))
}

/**
 * The tunnel each website was last opened through in this run, for the requests Orivon makes about it (its files kept for later,
 * its name proved again): they may run on after the tab has moved on or closed, with no page to say how they leave. It holds
 * until the website is opened in a session with no tunnel. Never written to disk.
 */
export function createOpenedThrough (): { readonly opened: (origin: string, way: PageWay) => void, readonly tunnelOf: (origin: string) => TunnelKind | undefined } {
  const through = new Map<string, TunnelKind>()
  return {
    opened: (origin, way) => {
      if (isTunnelKind(way)) through.set(origin, way)
      else if (way === 'own') through.delete(origin)
    },
    tunnelOf: (origin) => through.get(origin)
  }
}

/**
 * The tunnel of Orivon's own requests about the website at `origin`: that of a tab with a choice that shows it (`showing`), else the
 * one it was last opened through (`openedThrough`), unless a page of it that leaves by the website's own way shows (`wayOf`). Its
 * icon, score and update check then go as that page does. Undefined for none. The pages are walked only for a website a tunnel opened.
 */
export function tunnelOfAsking (windows: Pick<WindowRegistry, 'all'>, origin: string, facts: { readonly showing: TunnelKind | undefined, readonly openedThrough: TunnelKind | undefined, readonly wayOf: (page: WebContents, origin: string) => PageWay }): TunnelKind | undefined {
  if (facts.showing !== undefined || facts.openedThrough === undefined) return facts.showing
  for (const window of windows.all()) {
    if (window.window.isDestroyed()) continue
    for (const id of window.tabs.ids()) {
      const page = window.tabs.liveWebContents(id)
      if (page !== undefined && originFromUrl(page.getURL()) === origin && facts.wayOf(page, origin) === 'own') return undefined
    }
  }
  return facts.openedThrough
}

/** The tabs that carry a choice, in every window. */
export function * tabsWithChoice (windows: Pick<WindowRegistry, 'all'>): Generator<ShownTab> {
  for (const window of windows.all()) {
    if (window.window.isDestroyed()) continue
    for (const id of window.tabs.ids()) {
      const record = window.tabs.record(id)
      if (record?.tunnelChoice !== undefined) yield { choice: record.tunnelChoice, url: window.tabs.liveWebContents(id)?.getURL() ?? '', inflightUrl: record.inflightUrl }
    }
  }
}

/** How many tabs carry each choice, by the word a report has for it (`wordOf`): counts only, never an address, an origin or a tunnel's key. */
export function tabChoiceCounts (windows: Pick<WindowRegistry, 'all'>, wordOf: (choice: TabTunnelChoice) => string): Readonly<Record<string, number>> {
  const counts: Record<string, number> = { proxy: 0, direct: 0, installed: 0 }
  for (const tab of tabsWithChoice(windows)) if (tab.choice !== undefined) counts[wordOf(tab.choice)] = (counts[wordOf(tab.choice)] ?? 0) + 1
  return counts
}

/** A title a website made is cut here: the prompt that lists the tabs shows it on one line, and the popup is not the place for an essay. */
const TITLE_LIMIT = 300

/**
 * The tabs that carry a choice, in every window, named as the tunnel popup lists them: the page's own title, else the address it
 * shows, and what a sleeping tab kept of both. An empty name is a tab with neither (a new tab before it has loaded).
 */
export function browserTunnelTabs (windows: Pick<WindowRegistry, 'all'>): BrowserTunnelTab[] {
  const tabs: BrowserTunnelTab[] = []
  for (const window of windows.all()) {
    if (window.window.isDestroyed()) continue
    for (const id of window.tabs.ids()) {
      const record = window.tabs.record(id)
      if (record?.tunnelChoice === undefined) continue
      const contents = window.tabs.liveWebContents(id)
      const title = (contents?.getTitle() ?? record.sleeping?.title ?? '').trim()
      const url = contents?.getURL() ?? record.sleeping?.url ?? ''
      tabs.push({ title: (title === '' ? ADDRESSES.displayUrl(url) : title).slice(0, TITLE_LIMIT), choice: record.tunnelChoice })
    }
  }
  return tabs
}
