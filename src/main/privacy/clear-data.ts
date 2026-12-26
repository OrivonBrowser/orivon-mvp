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

export interface ClearResult {
  /** Whether everything asked for was cleared now: nothing failed and nothing is written down for later. */
  readonly ok: boolean
  /** What could not be cleared, by the name the page uses for it. */
  readonly failed: readonly string[]
  /** What could not be cleared now and was written down to be cleared at the first start that can, by the name the page uses for it. Left out when there is none. */
  readonly owed?: readonly string[]
}

export interface ClearDeps {
  readonly history: Pick<HistoryService, 'removeRange' | 'clear'>
  readonly zoom: Pick<ZoomStore, 'clear'>
  /** The answers given per site: what a site may use, and what it may show. */
  readonly siteSettings: { readonly resetAll: () => void }
  /** The session ordinary websites run in. */
  readonly websites: Pick<Session, 'clearData' | 'clearStorageData'>
  /** The sessions local files run in, the shared one and each recorded file's: their storage and cache go with every website's. */
  readonly localFiles?: () => ReadonlyArray<Pick<Session, 'clearData' | 'clearStorageData'>>
  /** The session of its own each website with a tunnel setting has had: its storage and cache go with every website's. */
  readonly siteSessions?: () => ReadonlyArray<Pick<Session, 'clearData' | 'clearStorageData'>>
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
  /** Ends the ids of models each site was given, but those of the kept apps. */
  readonly forgetModelIds?: (spared: readonly string[]) => Promise<void>
  /** What the IPFS node and the verifier host kept about the sites they served (blocks, and the Swarm chunk files an earlier build kept): deleted with the cache and with all history. */
  readonly forgetNodeData?: () => Promise<void>
  /** What the person chose for each site about where it loads from: forgotten with site settings and with all history, since the choices name sites visited. */
  readonly forgetLoadChoices?: () => void
  /** The integrations sites were let run for themselves: every choice forgotten and every host ended, with site settings and with all history, since the choices name sites visited. */
  readonly forgetOnTheFly?: () => Promise<void>
  /** The versions of integrations the person kept the old one of, by site: forgotten with site settings and with all history, since they name sites visited. */
  readonly forgetKeptVersions?: () => void
  /** Ends the hosts of the integrations sites run for themselves, which clears what they stored; the choices stay. Part of clearing site data. */
  readonly endOnTheFlyHosts?: () => Promise<void>
  /** What each site was let use from the browser by standard code, remembered or not: forgotten with site settings. An integration's grants stay. */
  readonly forgetCodeGrants?: () => Promise<void>
  /** How each site came to be connected to the wallet, the codes the person switched off and the address choices kept for sites, with site settings and only once the code grants are forgotten. An integration's stay. Throws an error with `owed` true when the file could not be read and the forget was written down. */
  readonly forgetWalletConnections?: () => void
  /** Whether the wallet could not read its file of connections, which only setting the file aside lets go of: a failure to forget them is then named for that cause. */
  readonly walletConnectionsBlocked?: () => boolean
  /** What the integrations sites run for themselves may use of an Account: every "Account (specific)" grant, with site settings. Throws when the removal could not be kept. */
  readonly forgetAccountSpecificGrants?: () => void
  /** The Website level each site last earned, which stays while a site cannot be looked at again: forgotten with site data, the cache and all history. */
  readonly forgetEarnedLevels?: () => void
  /** The sites opened in tunnels whose sign-ins the browser keeps the same as normal browsing's (Settings, Tunnels), and the copies of their cookies in the tunnel profiles: forgotten with any history, since the list carries no times. */
  readonly forgetMirroredSites?: () => Promise<void>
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

/** Whether a step threw because what it was to forget could not be forgotten yet and was written down to be forgotten later (an error with `owed` true), which is not a failure. */
const wasWrittenDown = (error: unknown): boolean => error instanceof Error && (error as { owed?: unknown }).owed === true

/** Whether a step cleared what it holds but still owes a forget it could not finish, or a list it cannot read (an error with `stuck` true): the page names the cause and the way out. */
const wasStuck = (error: unknown): boolean => error instanceof Error && (error as { stuck?: unknown }).stuck === true

export async function clearBrowsingData (request: ClearRequest, deps: ClearDeps): Promise<ClearResult> {
  const failed: string[] = []
  const owed: string[] = []
  /** Runs a step. One that wrote its forget down for later is listed under `owedName` (its own name when left out) and still counts as done for what depends on it. */
  const attempt = async (name: string, run: () => void | Promise<void>, owedName = name): Promise<boolean> => {
    try {
      await run()
      return true
    } catch (error) {
      if (wasWrittenDown(error)) {
        console.warn(`[orivon] clearing ${name} was written down to be made later: ${(error as Error).message}`)
        owed.push(owedName)
        return true
      }
      console.error(`[orivon] clearing ${name} failed:`, error)
      failed.push(wasStuck(error) ? `${name}Stuck` : name)
      return false
    }
  }

  if (request.history === 'all') await attempt('history', () => { deps.history.clear() })
  else if (request.history !== 'none') await attempt('history', () => { deps.history.removeRange(deps.now() - RANGE_MS[request.history as 'hour' | 'day' | 'week'], deps.now()) })
  if (request.siteData) {
    await attempt('siteData', async () => {
      // An allowed app's own origin is spared: that is the option for the data of Web3sites kept offline to clear. The Cache API cannot be told by origin, so it goes for the whole session.
      const apps = [...(deps.appOrigins?.() ?? [])]
      const spared = apps.length === 0 ? {} : { excludeOrigins: apps }
      await deps.websites.clearData({ dataTypes: [...SITE_DATA], ...spared })
      // What a site keeps through the Cache API: `clearData` files it under the HTTP cache, which is a choice of its own.
      await deps.websites.clearStorageData({ storages: ['cachestorage'] })
      for (const other of deps.localFiles?.() ?? []) {
        await other.clearData({ dataTypes: [...SITE_DATA] })
        await other.clearStorageData({ storages: ['cachestorage'] })
      }
      for (const other of deps.siteSessions?.() ?? []) {
        await other.clearData({ dataTypes: [...SITE_DATA], ...spared })
        await other.clearStorageData({ storages: ['cachestorage'] })
      }
      // The sessions of a site's own integrations are in memory, one for each, and no session above is theirs: ending a host clears its session.
      await deps.endOnTheFlyHosts?.()
      await deps.forgetModelIds?.(apps)
    })
  }
  if (request.cache) {
    await attempt('cache', async () => {
      await deps.websites.clearData({ dataTypes: ['cache'] })
      for (const other of [...(deps.localFiles?.() ?? []), ...(deps.siteSessions?.() ?? [])]) await other.clearData({ dataTypes: ['cache'] })
    })
  }
  if (request.cache || request.history === 'all') await attempt('nameSchemes', async () => { await deps.forgetNameSchemes() })
  if (request.cache || request.history === 'all') await attempt('nodeData', async () => { await deps.forgetNodeData?.() })
  if (request.siteData || request.cache || request.history !== 'none') await attempt('nameLookups', () => { deps.forgetNameLookups?.() })
  if (request.siteData || request.cache || request.history === 'all') await attempt('earnedLevels', () => { deps.forgetEarnedLevels?.() })
  if (request.siteSettings || request.history === 'all') await attempt('loadChoices', () => { deps.forgetLoadChoices?.() })
  if (request.siteSettings || request.history === 'all') await attempt('onTheFly', async () => { await deps.forgetOnTheFly?.() })
  if (request.siteSettings || request.history === 'all') await attempt('keptVersions', () => { deps.forgetKeptVersions?.() })
  if (request.history !== 'none') await attempt('tunnelSignIns', async () => { await deps.forgetMirroredSites?.() })
  if (request.zoomLevels) await attempt('zoomLevels', () => { deps.zoom.clear() })
  if (request.siteSettings) {
    const grantsForgotten = await attempt('codeGrants', async () => { await deps.forgetCodeGrants?.() })
    // Not while the grants stay: a site left holding a grant would be connected to an address the person already let go of.
    const connections = deps.walletConnectionsBlocked?.() === true ? 'walletConnectionsBlocked' : 'walletConnections'
    if (grantsForgotten) await attempt(connections, () => { deps.forgetWalletConnections?.() }, 'walletConnections')
    else if (deps.forgetWalletConnections !== undefined) failed.push(connections)
    await attempt('accountSpecificGrants', () => { deps.forgetAccountSpecificGrants?.() })
  }
  if (request.siteSettings) await attempt('siteSettings', () => { deps.siteSettings.resetAll() })
  if (request.appData) {
    await attempt('appData', async () => {
      await deps.forgetAppAnswers?.()
      for (const session of await deps.appSessions()) await session.clearData()
      // An app that runs where websites run left its data in their sessions, under its origin: the shared one and each profile's.
      const apps = [...(deps.appOrigins?.() ?? [])]
      if (apps.length === 0) return
      for (const where of [deps.websites, ...(deps.siteSessions?.() ?? [])]) {
        await where.clearData({ origins: apps })
        for (const origin of apps) await where.clearStorageData({ origin, storages: ['cachestorage'] })
      }
    })
  }
  return { ok: failed.length === 0 && owed.length === 0, failed, ...(owed.length > 0 && { owed }) }
}
