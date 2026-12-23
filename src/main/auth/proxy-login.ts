// A proxy's challenge as Electron hands it over, answered from the one record of the sign-ins given to proxies (proxy-sign-ins.ts):
// a request of a page or of a host process by the `login` event, and one main makes itself by the `login` of its own request.
// Pure over its dependencies.

import type { AuthInfo, WebContents } from 'electron'
import { FRONT_REALM } from '../route/front.js'
import type { ProxyTab } from './proxy-sheet.js'
import type { ProxyServer, ProxySignIns } from './proxy-sign-ins.js'

export interface ProxyLoginDeps {
  readonly signIns: Pick<ProxySignIns<ProxyTab>, 'ask'>
  /** How the proxy at `host:port` is reached by whoever sends `url`: the event does not say. */
  readonly transport: (url: string, host: string, port: number, contents?: WebContents) => Promise<ProxyServer['transport']>
}

type Reply = (username?: string, password?: string) => void

/** What one request was last answered with, so that a proxy asking again is told from one asking first. */
export interface AskedRequest {
  readonly url: string
  /** `to`: the proxy, kind and realm it was for. A redirect may take the same request to another. */
  tried?: { readonly to: string, readonly revision: number }
}

interface ProxyRequest {
  readonly info: Pick<AuthInfo, 'host' | 'port' | 'realm' | 'scheme'>
  readonly request: AskedRequest
  /** The page's own tab, for a request of a page. */
  readonly tab?: ProxyTab | undefined
  readonly opened?: boolean
  /** Whoever asks is no tab and nothing a tab waits for: only an answer already given is used. */
  readonly knownOnly?: boolean
  readonly contents?: WebContents | undefined
}

/** Calls `reply` once, with the person's answer for that proxy or with nothing, which ends the request at the proxy's refusal. Never throws. */
export async function answerProxy (deps: ProxyLoginDeps, { info, request, tab, opened, knownOnly, contents }: ProxyRequest, reply: Reply): Promise<void> {
  let given: { readonly username: string, readonly password: string } | undefined
  try {
    const { host, port, realm, scheme } = info
    // One of Orivon's own fronts that nobody signed in to: it is no proxy the person knows of.
    if (host === '127.0.0.1' && realm === FRONT_REALM) { reply(); return }
    // An address in brackets here is bare in the proxy settings, and in what a local node says of the same proxy.
    const bare = host.replace(/^\[|\]$/g, '')
    const server: ProxyServer = { transport: await deps.transport(request.url, bare, port, contents), host: bare, port, kind: scheme, realm }
    const to = JSON.stringify(server)
    const answer = await deps.signIns.ask({
      server,
      from: tab === undefined ? 'own' : 'page',
      url: request.url,
      ...(tab === undefined ? {} : { tab }),
      ...(opened === true ? { opened } : {}),
      ...(knownOnly === true ? { knownOnly } : {}),
      ...(request.tried?.to === to ? { tried: request.tried.revision } : {})
    })
    if (!('none' in answer)) {
      request.tried = { to, revision: answer.revision }
      given = answer
    }
  } catch {
    console.error('[auth] a proxy could not be answered')
  }
  try {
    if (given === undefined) reply()
    else reply(given.username, given.password)
  } catch {
    // The request was given up on while the person was typing.
  }
}

/** Requests that a proxy asked again are found by who made them and what for: Electron's event names no request. */
const MAX_REQUESTS = 500

export class AskedRequests {
  private readonly known = new Map<string, AskedRequest>()

  /** The request a `login` event is about: a new one when the proxy asks for the `first` time. */
  of (asker: string, url: string, first: boolean): AskedRequest {
    const key = `${asker} ${url}`
    const before = first ? undefined : this.known.get(key)
    if (before !== undefined) return before
    const request: AskedRequest = { url }
    this.known.delete(key)
    this.known.set(key, request)
    for (const oldest of this.known.keys()) {
      if (this.known.size <= MAX_REQUESTS) break
      this.known.delete(oldest)
    }
    return request
  }
}
