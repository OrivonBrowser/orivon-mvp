// Whether the computer's proxy applies to the server a request is about to be dialled at. A PAC script answers for each server, and only main can ask it
// (`app.resolveProxy`), so the host asks main at each dial; what it heard when it started says no more than that a proxy applies to everything it dials.

import type { DirectFetch } from './direct-fetch.js'
import type { WebFetch } from './egress.js'
import { EgressRefused } from './egress.js'
import type { FromHost, ProxyAnswer } from './protocol.js'
import { namesItsAddress } from './url-fence.js'

/** How long one question waits on main, past its own limit on the system's answer. */
export const PROXY_ANSWER_TIMEOUT_MS = 5_000

export interface ProxyAsker {
  /** Whether no proxy applies to `url`. No answer in time is a proxy that applies. */
  readonly direct: (url: string) => Promise<boolean>
  readonly receive: (answer: ProxyAnswer) => void
}

export function createProxyAsker (post: (message: FromHost) => void, timeoutMs: number = PROXY_ANSWER_TIMEOUT_MS): ProxyAsker {
  let nextId = 1
  const waiting = new Map<number, { readonly origin: string, readonly settle: (direct: boolean) => void }>()
  return {
    direct: async (url) => {
      const id = nextId++
      const origin = new URL(url).origin
      return await new Promise<boolean>((resolve) => {
        const settle = (direct: boolean): void => {
          clearTimeout(timer)
          waiting.delete(id)
          resolve(direct)
        }
        const timer = setTimeout(() => { settle(false) }, timeoutMs)
        waiting.set(id, { origin, settle })
        post({ type: 'proxy-lookup', id, origin })
      })
    },
    receive: (answer) => {
      const pending = waiting.get(answer.id)
      if (pending !== undefined && pending.origin === answer.origin) pending.settle(answer.direct)
    }
  }
}

/**
 * `pinned`, taken only while no proxy applies to the URL it dials: otherwise the request goes by name through `named`, which the proxy carries, under the same
 * rules (no redirect followed, no credential). A plain-HTTP server is never sent by name unless its URL is the address the fence checked.
 */
export function unlessProxied (pinned: DirectFetch, named: WebFetch, direct: ProxyAsker['direct']): DirectFetch {
  return async (url, init, addresses) => {
    if (await direct(url)) return await pinned(url, init, addresses)
    init?.signal?.throwIfAborted()
    if (new URL(url).protocol === 'http:' && !namesItsAddress(url, {})) throw new EgressRefused('a plain-HTTP server is reached only at the address Orivon checked, and a proxy is in the way')
    return await named(url, { ...init, redirect: 'manual', credentials: 'omit' })
  }
}
