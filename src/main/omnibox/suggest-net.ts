// The network half of engine suggestions, kept apart so the rest of the omnibox never imports Electron.
// `net.fetch` with `credentials: 'omit'` sends and stores no cookie; the request also carries no referrer.
import { net } from 'electron'
import type { FetchImpl } from './suggest-fetch.js'
import { hasSiteTunnel, ownFetch, ownFetchForTab } from '../route/own-requests.js'
import type { OwnFetch } from '../route/own-requests.js'
import { tunnelOfChoice } from '../route/tab-tunnel.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'

/**
 * The suggestions are asked about as the engine is browsed: in the tunnel of the host asked, else of `searched` (the site a
 * search goes to, which may be another host), else through the tunnel while the whole browser is on it, or not at all. For the tab in front with a
 * tunnel choice they are asked through that tunnel's profile session, or not at all: what is typed there never leaves directly.
 */
export function suggestFetchFor (choice: TabTunnelChoice | undefined, searched?: string): FetchImpl {
  const sent: OwnFetch = async (url, init) => await net.fetch(url, init)
  const kind = tunnelOfChoice(choice)
  if (kind !== undefined) return ownFetchForTab(sent, kind)
  return async (url, init) => {
    const asked = new URL(url).origin
    return await ownFetch(sent, hasSiteTunnel(asked) ? asked : searched ?? asked)(url, init)
  }
}
