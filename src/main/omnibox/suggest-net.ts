// The network half of engine suggestions, kept apart so the rest of the omnibox never imports Electron.
// `net.fetch` with `credentials: 'omit'` sends and stores no cookie; the request also carries no referrer.
import { net } from 'electron'
import type { FetchImpl } from './suggest-fetch.js'
import { hasSiteTunnel, ownFetch, ownFetchForTab } from '../route/own-requests.js'
import type { OwnFetch } from '../route/own-requests.js'
import { tunnelOfChoice } from '../route/tab-tunnel.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import { isSafeFaviconUrl } from '../browsing/favicon-fetch.js'
import type { Resolver } from '../../broker/policy/connect.js'
import { electronResolveSite } from '../../loader/electron/resolve.js'
import { testSuggestEndpoint } from './suggest-test-seam.js'

const hostOf = (address: string): string | undefined => {
  try { return new URL(address.split('%s').join('x')).hostname } catch { return undefined }
}

/**
 * Whether the main process may send the typed text to `url`: the test build's own seam, or an address an engine's
 * declaration names that is public, the browser's own engines' and a site's alike (T12: a site must not make the main process reach this computer or its network,
 * by a literal address or by a name that resolves to one).
 */
export async function mayReachSuggestAddress (url: string, resolveHost: Resolver, routed: boolean, seam: string | null = testSuggestEndpoint()): Promise<boolean> {
  const host = hostOf(url)
  if (host === undefined) return false
  if (seam !== null && hostOf(seam) === host) return true
  return await isSafeFaviconUrl(url, '', resolveHost, { routed })
}

/**
 * The suggestions are asked about as the engine is browsed: in the tunnel of the host asked, else of `searched` (the site a
 * search goes to, which may be another host), else through the tunnel while the whole browser is on it, or not at all. For the tab in front with a
 * tunnel choice they are asked through that tunnel's profile session, or not at all: what is typed there never leaves directly.
 * Either way the address must pass `mayReachSuggestAddress`; a name asked through a tunnel is resolved at its far end, so none is looked up here.
 */
export function suggestFetchFor (choice: TabTunnelChoice | undefined, searched?: string): FetchImpl {
  const sent: OwnFetch = async (url, init) => await net.fetch(url, init)
  const kind = tunnelOfChoice(choice)
  return async (url, init) => {
    const asked = new URL(url).origin
    const about = hasSiteTunnel(asked) ? asked : searched ?? asked
    const routed = kind !== undefined || electronResolveSite.atFarEnd?.(about) === true
    if (!await mayReachSuggestAddress(url, electronResolveSite, routed)) throw new Error('suggestion address is not public')
    return await (kind === undefined ? ownFetch(sent, about) : ownFetchForTab(sent, kind))(url, init)
  }
}
