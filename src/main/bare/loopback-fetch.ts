// The one network read of this folder: a file of the worker pack a page on a loopback address lists, from that page's own
// dev server. `net.fetch`, not Node's fetch, because only Chromium's resolver maps a `localhost` name; imported
// dynamically, as `../browsing/favicon-fetch.ts` explains.
import { readCapped } from '../browsing/favicon-fetch.js'
import type { FetchCapped } from './pack-sources.js'

const FETCH_TIMEOUT_MS = 30_000

export const netFetchCapped: FetchCapped = async (url, cap) => {
  const { net } = await import('electron')
  try {
    const response = await net.fetch(url, { credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!response.ok) return null
    return await readCapped(response.body, cap)
  } catch {
    return null
  }
}
