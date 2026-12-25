// "Clear browsing data": what is forgotten and how far back. History goes back
// as far as the person chose; the browser's stored site data and cache cannot
// be limited by time, so they are all or nothing. A cache-served app's own
// storage is kept apart, in its own session, so it is only cleared when
// asked for by name; an allowed app that runs where websites run keeps it
// in their sessions, and is told from them by origin; a granted-without-
// install app has no session of its own and its storage is ordinary site
// data instead (README.md's Design notes).
import type { Session } from 'electron'
import type { HistoryService } from '../history/history-service.js'
import type { ZoomStore } from '../zoom/zoom-store.js'
import { DATA_WITHOUT_COOKIES, hostsOf, removeCookiesWhere, type StoredDataSession } from './origin-data.js'

export const HISTORY_RANGES = ['none', 'hour', 'day', 'week', 'all'] as const
export type HistoryRange = (typeof HISTORY_RANGES)[number]

export interface ClearRequest {
  readonly history: HistoryRange
  /** Cookies and the storage sites keep in the browser, for every ordinary website. */
  readonly siteData: boolean
  readonly cache: boolean
  readonly zoomLevels: boolean
  /** The browser storage of every app that holds permissions. */
  readonly appData: boolean
  /** What each site was allowed or blocked from doing, notifications included. */
  readonly siteSettings: boolean
}

/** The stores a clear goes through, each named so the page can say which one failed. */
export type ClearStep = 'history' | 'siteData' | 'cache' | 'nameSchemes' | 'nodeData' | 'nameLookups' | 'icons' | 'earnedLevels' | 'tunnelSignIns' | 'zoomLevels' | 'siteSettings' | 'appData' | 'crashPages' | 'declinedApps'

export interface ClearResult {
  readonly ok: boolean
  /** What could not be cleared, by the name the page uses for it. */
  readonly failed: readonly ClearStep[]
}

export interface ClearDeps {
  readonly history: Pick<HistoryService, 'removeRange' | 'clear'>
  readonly zoom: Pick<ZoomStore, 'clear'>
  /** The answers given per site: what a site may use, and what it may show. */
  readonly siteSettings: { readonly resetAll: () => void }
  /** The sites whose first-visit question was closed, a record of sites visited: forgotten with all history, and with site settings. */
  readonly forgetDeclinedApps?: () => void
  /** The session ordinary websites run in. */
  readonly websites: Pick<Session, 'clearStorageData'> & StoredDataSession
  /** The sessions local files run in, the shared one and each recorded file's: their storage and cache go with every website's. */
  readonly localFiles?: () => ReadonlyArray<Pick<Session, 'clearData' | 'clearStorageData'>>
  /** The session of its own each website with a tunnel setting has had: its storage and cache go with every website's. */
  readonly siteSessions?: () => ReadonlyArray<Pick<Session, 'clearStorageData'> & StoredDataSession>
  /** Forgets which websites had storage in a profile session, keeping the ones `spared` names. */
  readonly forgetSiteRecords?: (spared: ReadonlySet<string>) => void
  /** The sessions of the pages apps show inside themselves that exist, of the named apps only when given. A shown site stays signed in there. */
  readonly shownSessions?: (appOrigins?: readonly string[]) => ReadonlyArray<Pick<Session, 'clearData' | 'clearStorageData'>>
  /** The session of each app that holds permissions. */
  readonly appSessions: () => Promise<ReadonlyArray<Pick<Session, 'clearData'>>>
  /** The origins of the allowed apps that run where websites run: their storage sits in the websites' sessions, and is the app's data, never the websites'. */
  readonly appOrigins?: () => readonly string[]
  /** The notification answer of every app: it goes with the app's data, as it is that app the person removes. */
  readonly forgetAppAnswers?: () => Promise<void>
  /** The network each `.eth` name was last found on: a record of the names visited, forgotten with the cache and with all history. */
  readonly forgetNameSchemes: () => Promise<void>
  /** The addresses the name relay's lookups kept, one cache for every relayed session: a name that answers at once is one asked for lately, so they go with any browsing data a person clears. */
  readonly forgetNameLookups?: () => void
  /** The tabs' icons kept in memory, each a record of a site visited: dropped with any browsing data a person clears. */
  readonly forgetIcons?: () => void
  /** What the IPFS node and the verifier host kept about the sites they served (blocks, Swarm chunks): deleted with the cache and with all history. */
  readonly forgetNodeData?: () => Promise<void>
  /** The Website level each site last earned, which stays while a site cannot be looked at again: forgotten with site data, the cache and all history. */
  readonly forgetEarnedLevels?: () => void
  /** The sites opened in tunnels whose sign-ins the browser keeps the same as normal browsing's (Settings, Tunnels), and the copies of their cookies in the tunnel profiles: forgotten with any history, since the list carries no times. */
  readonly forgetMirroredSites?: () => Promise<void>
  /** The page addresses in the crash records made since a time: they name sites visited, as history does. */
  readonly forgetCrashPages?: (since: number) => void
  readonly now: () => number
}

const RANGE_MS: Record<'hour' | 'day' | 'week', number> = { hour: 3_600_000, day: 86_400_000, week: 604_800_000 }
const SITE_DATA = ['cookies', 'localStorage', 'indexedDB', 'serviceWorkers', 'webSQL', 'fileSystems', 'backgroundFetch'] as const

/** The request a page sent, or null when it is not one. */
export function parseClearRequest (value: unknown): ClearRequest | null {
  if (typeof value !== 'object' || value === null) return null
  const { history, siteData, cache, zoomLevels, appData, siteSettings } = value as Record<string, unknown>
  if (!(HISTORY_RANGES as readonly unknown[]).includes(history)) return null
  if (![siteData, cache, zoomLevels, appData, siteSettings].every((flag) => typeof flag === 'boolean')) return null
  return { history: history as HistoryRange, siteData: siteData as boolean, cache: cache as boolean, zoomLevels: zoomLevels as boolean, appData: appData as boolean, siteSettings: siteSettings as boolean }
}

export async function clearBrowsingData (request: ClearRequest, deps: ClearDeps): Promise<ClearResult> {
  const failed: ClearStep[] = []
  const attempt = async (name: ClearStep, run: () => void | Promise<void>): Promise<void> => {
    try {
      await run()
    } catch (error) {
      console.error(`[orivon] clearing ${name} failed:`, error)
      failed.push(name)
    }
  }

  if (request.history === 'all') await attempt('history', () => { deps.history.clear() })
  else if (request.history !== 'none') await attempt('history', () => { deps.history.removeRange(deps.now() - RANGE_MS[request.history as 'hour' | 'day' | 'week'], deps.now()) })
  if (request.siteData) {
    await attempt('siteData', async () => {
      // An allowed app's own origin is spared: that is App data's to clear. The Cache API cannot be told by origin, so it goes for the whole session.
      const apps = [...(deps.appOrigins?.() ?? [])]
      const spared = apps.length === 0 ? {} : { excludeOrigins: apps }
      // `excludeOrigins` spares a whole registrable domain's cookies, so those of every host but an app's own go by name.
      const kept = hostsOf(apps)
      const sweep = async (where: StoredDataSession): Promise<void> => {
        if (apps.length > 0) await removeCookiesWhere(where.cookies, (host) => !kept.has(host))
      }
      await deps.websites.clearData({ dataTypes: [...SITE_DATA], ...spared })
      await sweep(deps.websites)
      // What a site keeps through the Cache API: `clearData` files it under the HTTP cache, which is a choice of its own.
      await deps.websites.clearStorageData({ storages: ['cachestorage'] })
      for (const other of deps.localFiles?.() ?? []) {
        await other.clearData({ dataTypes: [...SITE_DATA] })
        await other.clearStorageData({ storages: ['cachestorage'] })
      }
      for (const other of deps.siteSessions?.() ?? []) {
        await other.clearData({ dataTypes: [...SITE_DATA], ...spared })
        await sweep(other)
        await other.clearStorageData({ storages: ['cachestorage'] })
        // A profile with no record is not opened to be cleared again, so what it cached of the sites forgotten below goes now.
        await other.clearData({ dataTypes: ['cache'] })
      }
      // What an allowed website shows inside itself is signed in on its own session.
      for (const shown of apps.length === 0 ? [] : deps.shownSessions?.(apps) ?? []) {
        await shown.clearData({ dataTypes: [...SITE_DATA] })
        await shown.clearStorageData({ storages: ['cachestorage'] })
      }
      deps.forgetSiteRecords?.(new Set(apps))
    })
  }
  if (request.cache) {
    await attempt('cache', async () => {
      await deps.websites.clearData({ dataTypes: ['cache'] })
      for (const other of [...(deps.localFiles?.() ?? []), ...(deps.siteSessions?.() ?? []), ...(deps.shownSessions?.() ?? [])]) await other.clearData({ dataTypes: ['cache'] })
    })
  }
  if (request.cache || request.history === 'all') await attempt('nameSchemes', async () => { await deps.forgetNameSchemes() })
  if (request.cache || request.history === 'all') await attempt('nodeData', async () => { await deps.forgetNodeData?.() })
  if (request.siteData || request.cache || request.history !== 'none') await attempt('nameLookups', () => { deps.forgetNameLookups?.() })
  if (request.siteData || request.cache || request.history !== 'none') await attempt('icons', () => { deps.forgetIcons?.() })
  if (request.siteData || request.cache || request.history === 'all') await attempt('earnedLevels', () => { deps.forgetEarnedLevels?.() })
  if (request.history !== 'none') await attempt('tunnelSignIns', async () => { await deps.forgetMirroredSites?.() })
  if (request.history !== 'none') {
    const since = request.history === 'all' ? 0 : deps.now() - RANGE_MS[request.history]
    await attempt('crashPages', () => { deps.forgetCrashPages?.(since) })
  }
  if (request.zoomLevels) await attempt('zoomLevels', () => { deps.zoom.clear() })
  if (request.siteSettings) await attempt('siteSettings', () => { deps.siteSettings.resetAll() })
  else if (request.history === 'all') await attempt('declinedApps', () => { deps.forgetDeclinedApps?.() })
  if (request.appData) {
    await attempt('appData', async () => {
      await deps.forgetAppAnswers?.()
      for (const session of await deps.appSessions()) await session.clearData()
      // Every shown page's session, also of an app whose grant is gone.
      for (const shown of deps.shownSessions?.() ?? []) {
        await shown.clearData()
        await shown.clearStorageData({ storages: ['cachestorage'] })
      }
      // An app that runs where websites run left its data in their sessions, under its origin: the shared one and each profile's.
      const apps = [...(deps.appOrigins?.() ?? [])]
      if (apps.length === 0) return
      for (const where of [deps.websites, ...(deps.siteSessions?.() ?? [])]) {
        await where.clearData({ origins: apps, dataTypes: [...DATA_WITHOUT_COOKIES] })
        const hosts = hostsOf(apps)
        await removeCookiesWhere(where.cookies, (host) => hosts.has(host))
        for (const origin of apps) await where.clearStorageData({ origin, storages: ['cachestorage'] })
      }
    })
  }
  return { ok: failed.length === 0, failed }
}
