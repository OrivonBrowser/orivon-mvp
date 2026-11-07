// The one `fetch` through which the node the person named is asked. It sends a request to that node's address and to no other, adds the token as the
// header of a request to it and nowhere else, follows no redirect, bounds every answer in bytes and every request in time, and says nothing of the
// token in what it throws. The road is chosen by the address: a node on this computer or a home network is asked directly, a name by the person's
// route, after the name was looked up and found to lead nowhere inside.

import type { FenceHost } from '../../../protocols/verifier-host/url-fence.js'
import type { NodeAddress } from './address.js'
import { cappedAnswer, withinTime } from './bounded.js'
import { reachRefusal } from './reach.js'
import { bearer, scrubbed } from './token.js'

export type NodeFetch = (url: string, init?: RequestInit) => Promise<Response>

/** The two ways out. `local` dials only `localhost`, a loopback literal or a private one; `route` is the person's route. */
export interface Roads {
  readonly local: NodeFetch
  readonly route: NodeFetch
  /** The lookup a name is judged with, read at each use: whether a tunnel carries the request changes with the person's setting. */
  readonly fence: () => FenceHost
}

export interface NodeFetchOptions {
  readonly address: NodeAddress & { ok: true }
  readonly roads: Roads
  /** The token of the node, read for each request and never kept here. */
  readonly token: () => Promise<string | undefined>
  /** How long a request may take when its caller names no sooner end. */
  readonly deadlineMs: number
  readonly maxAnswerBytes?: number
  readonly now?: () => number
}

/** Why a request was not made. Its message is fixed text: it names neither the address nor the token. */
export class NodeRefused extends Error {
  override readonly name = 'NodeRefused'
  constructor (readonly kind: 'elsewhere' | 'inside' | 'unresolved') {
    super(kind === 'elsewhere' ? 'a request for another address than the node\'s was not made' : 'the name of the node was not trusted, so nothing was sent')
  }
}

/** How long a name judged to lead nowhere inside is trusted before it is looked up again. */
const REACH_MEMORY_MS = 30_000

export function createNodeFetch (options: NodeFetchOptions): NodeFetch {
  const { address, roads, deadlineMs } = options
  const base = new URL(address.url)
  const now = options.now ?? Date.now
  let trustedUntil = 0

  async function judged (): Promise<void> {
    if (address.road === 'local' || now() < trustedUntil) return
    const refusal = await reachRefusal(address, roads.fence())
    if (refusal !== undefined) throw new NodeRefused(refusal)
    trustedUntil = now() + REACH_MEMORY_MS
  }

  return async (url, init = {}) => {
    const target = new URL(url)
    if (target.origin !== base.origin || !(target.pathname === base.pathname || target.pathname.startsWith(`${base.pathname}/`) || base.pathname === '/')) throw new NodeRefused('elsewhere')
    await judged()
    const token = await options.token()
    const headers = new Headers(init.headers)
    headers.delete('authorization')
    if (token !== undefined) headers.set('authorization', bearer(token))
    const send = address.road === 'local' ? roads.local : roads.route
    let response: Response
    try {
      response = await send(url, { ...init, headers, redirect: 'manual', signal: withinTime(init.signal, deadlineMs) })
    } catch (error) {
      const reason = error instanceof Error ? error : new Error('the node could not be reached')
      // The failure is rethrown with the token taken out of its words and the address left to the caller to mask.
      const clean = new Error(scrubbed(reason.message, token))
      clean.name = reason.name
      throw clean
    }
    return cappedAnswer(response, options.maxAnswerBytes)
  }
}
