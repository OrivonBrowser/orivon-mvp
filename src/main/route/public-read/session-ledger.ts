// What a read of a public page takes from an Electron session: the address each response came from, reported to a ledger of `connection-watch.ts` while a request is
// watched, and which proxy the session names for an address. The page reader and the hosted roads hand their sessions in here and keep one
// way of listening. Tied to Electron: it registers on the web-request events of the sessions it is handed and asks them `resolveProxy`; `electron` is imported for a type.
import type { Session } from 'electron'
import { webRequestOwnerFor } from '../../sessions/web-request-owner.js'
import type { ConnectLedger } from './connection-watch.js'

/** The schemes whose responses a watch reports: a read of a page over https, which the page reader and the hosted roads make, or one over http too (`orivon.fetch`, which reads a web address as a tab opens it). */
export type WatchedScheme = 'http' | 'https'

/**
 * Puts the listeners that report where each response came from in place on every session of `sessions()` (`onResponseStarted`, and `onBeforeRedirect` for a redirect,
 * which carry the server's `ip`), and returns what takes them out. It is the `attach` of the ledger it is given, so it is called when the first request is watched and
 * the listeners are on only while one is in flight: a session's listener sees every request of every page. Only a request the ledger watches is handed on. They listen to `schemes`, https alone unless a caller names more.
 */
export function watchConnections (ledger: ConnectLedger, sessions: () => Session[], schemes: readonly WatchedScheme[] = ['https']): () => void {
  const webUrls = { urls: schemes.map((scheme) => `${scheme}://*/*`) }
  const taken = sessions().flatMap((target) => {
    const owner = webRequestOwnerFor(target)
    return [
      owner.onResponseStarted(webUrls, (url) => ledger.watching(url), (details) => { ledger.reached(details.url, (details as { ip?: string }).ip) }),
      owner.onBeforeRedirect(webUrls, (url) => ledger.watching(url), (details) => { ledger.reached(details.url, details.ip) })
    ]
  })
  return () => { for (const handle of taken) handle.remove() }
}

/** The session's own answer for the proxy of an address, in the words of its script's list (`proxy-road.ts`): undefined when there is no session or it cannot say. */
export function proxyAnswerOf (session: Session | undefined): (url: string) => Promise<string | undefined> {
  return async (url) => {
    if (session === undefined) return undefined
    try {
      return await session.resolveProxy(url)
    } catch {
      return undefined
    }
  }
}
