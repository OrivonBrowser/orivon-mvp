// The one request that finds out whether a proxy takes the answer the person just typed, before anything that waits is given it.
// It is main's own, in a session nothing else sends through: Chromium hands an answer given to one request to every other of the
// same session at once, so a mistyped one given to a page would be sent as often as that session has requests, and an account
// locks after a few. Pure over the `net` and the session it is handed.

import type { Net, Session } from 'electron'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import type { ProxyChallenge } from '../../loader/electron/request-fetch.js'
import { within } from '../route/within.js'
import type { Credentials } from './auth-queue.js'
import type { ProxyServer } from './proxy-sign-ins.js'
import { proxyTransport } from './proxy-transport.js'

/**
 * How long the proxy may take to say whether it takes the answer: several times what a sign-in service waits before it refuses (two
 * or three seconds), and no longer, since a page waits for it. The answer then goes to whoever waits, as in any browser.
 */
export const WORD_MS = 10_000
const FORGET_MS = 2_000

/** `taken` or `refused`: the proxy's word on the answer. Undefined: it gave none in time, or could not be asked. */
export type ProxyWord = 'taken' | 'refused' | undefined

type TrialSession = Pick<Session, 'resolveProxy' | 'clearAuthCache' | 'closeAllConnections'>

/** How a request fails when the proxy took the sign-in and then refused, or did not reach, the address behind it. */
const PAST_THE_SIGN_IN = /\bERR_(TUNNEL_CONNECTION_FAILED|CERT_|SSL_)/
const REFUSED_STATUS = 407

function isFrom (server: ProxyServer, info: ProxyChallenge): boolean {
  return info.isProxy && info.host.replace(/^\[|\]$/g, '').toLowerCase() === server.host.toLowerCase() && info.port === server.port &&
    info.scheme?.toLowerCase() === server.kind.toLowerCase() && info.realm === server.realm
}

/** Asks for the server of `url`, an address that met the proxy, and signs in with `answer` where that very proxy asks, until `moved` fires: the system's proxy is another by then. One at a time in a session. Never rejects. */
export async function tryAtProxy (net: Pick<Net, 'request'>, session: TrialSession, server: ProxyServer, answer: Credentials, url: string, moved: AbortSignal): Promise<ProxyWord> {
  let sent = false
  let word: ProxyWord
  const over = new AbortController()
  try {
    // Nothing of the address but its server: a path may hold a key.
    const root = new URL('/', url).href
    // What an earlier trial left would be sent ahead of this answer.
    await within(Promise.all([session.clearAuthCache(), session.closeAllConnections()]), FORGET_MS)
    // Last before the request: a session that does not send the address through that proxy, the same way, would show it to another, or go round it.
    if (server.transport === 'unknown' || await proxyTransport(server.host, server.port, [async () => await session.resolveProxy(root)]) !== server.transport) return undefined
    const response = await createRequestFetch({
      net,
      session: session as Session,
      answer: (info, callback) => {
        const same = isFrom(server, info)
        if (same && !sent) { sent = true; callback(answer.username, answer.password); return }
        if (same) word = 'refused'
        callback()
        over.abort()
      }
    })(root, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.any([over.signal, moved, AbortSignal.timeout(WORD_MS)]) })
    response.body?.cancel().catch(() => {})
    if (sent && response.status !== REFUSED_STATUS) word = 'taken'
  } catch (error) {
    if (sent && word === undefined && error instanceof Error && PAST_THE_SIGN_IN.test(error.message)) word = 'taken'
  }
  return word
}
