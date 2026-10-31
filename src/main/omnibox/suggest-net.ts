// The network half of engine suggestions, kept apart so the rest of the omnibox never imports Electron.
// `net.fetch` with `credentials: 'omit'` sends and stores no cookie; the request also carries no referrer.
import { net } from 'electron'
import type { FetchImpl } from './suggest-fetch.js'
import { ownFetchForTab } from '../route/own-requests.js'
import { tunnelOfChoice } from '../route/tab-tunnel.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import { SEARCH_ENGINES } from '../browsing/search-engines.js'
import { isSafeFaviconUrl } from '../browsing/favicon-fetch.js'
import type { Resolver } from '../../broker/policy/connect.js'
import { electronResolveHost } from '../../loader/electron/resolve.js'
import { testSuggestEndpoint } from './suggest-test-seam.js'

const hostOf = (address: string): string | undefined => {
  try { return new URL(address.split('%s').join('x')).hostname } catch { return undefined }
}

const SHIPPED_HOSTS = new Set(SEARCH_ENGINES.flatMap((engine) => engine.suggestUrl === undefined ? [] : [hostOf(engine.suggestUrl)]))

/**
 * Whether the main process may send the typed text to `url`: a suggestion address Orivon ships, the test build's own seam, or
 * an address a site offered that is public (T12: a site must not make the main process reach this computer or its network,
 * by a literal address or by a name that resolves to one).
 */
export async function mayReachSuggestAddress (url: string, resolveHost: Resolver, routed: boolean, seam: string | null = testSuggestEndpoint()): Promise<boolean> {
  const host = hostOf(url)
  if (host === undefined) return false
  if (SHIPPED_HOSTS.has(host)) return true
  if (seam !== null && hostOf(seam) === host) return true
  return await isSafeFaviconUrl(url, '', resolveHost, { routed })
}

/**
 * While the whole browser is on the tunnel the suggestions are asked through it (`ownFetch`), or not at all. For the tab in front with a
 * tunnel choice they are asked through that tunnel's profile session, or not at all: what is typed there never leaves directly.
 * Either way the address must pass `mayReachSuggestAddress`; a name asked through a tunnel is resolved at its far end, so none is looked up here.
 */
export function suggestFetchFor (choice: TabTunnelChoice | undefined): FetchImpl {
  const tunnelled = tunnelOfChoice(choice) !== undefined
  const send = ownFetchForTab(async (url, init) => await net.fetch(url, init), tunnelOfChoice(choice))
  return async (url, init) => {
    const origin = new URL(url).origin
    const routed = tunnelled || electronResolveHost.atFarEnd?.(origin) === true
    if (!await mayReachSuggestAddress(url, electronResolveHost, routed)) throw new Error('suggestion address is not public')
    return await send(url, init)
  }
}
