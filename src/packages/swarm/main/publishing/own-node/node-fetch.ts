// The one `fetch` through which the node the person named is asked. It sends a request to that node's address and to no other, adds the token as the
// header of a request to it and nowhere else, follows no redirect, bounds every answer in bytes and every request in time, and says nothing of the
// token in what it throws. The road is chosen by the address: a node on this computer or a home network is asked directly, a name by the person's
// route, after the name was looked up and found to lead nowhere inside, and an answer that came by a name is judged by the address it came from.

import type { FenceHost } from '../../../../../protocols/verifier-host/url-fence.js'
import { ConnectedInside, connectionChecked, ProxyInside } from '../../../../../main/route/public-read/connection-watch.js'
import type { ConnectionCheck } from '../../../../../main/route/public-read/connection-watch.js'
import type { NodeAddress } from './address.js'
import { cappedAnswer, withinTime } from '../../../publisher/own-node/bounded.js'
import { reachRefusal } from './reach.js'
import type { NodeFetch } from '../../../publisher/own-node/read-back.js'
import { bearer, scrubbed } from '../../../publisher/own-node/token.js'
import type { CancelKind } from '../../../publisher/own-node/words.js'

export type { NodeFetch }

/** The two ways out. `local` dials only `localhost`, a loopback literal or a private one; `route` is the person's route. */
export interface Roads {
  readonly local: NodeFetch
  readonly route: NodeFetch
  /** The lookup a name is judged with, read at each use: whether a tunnel carries the request changes with the person's setting. */
  readonly fence: () => FenceHost
  /**
   * What the answers by `route` are judged with: the browser's report of the address each answer came from, and the road the request leaves by (asked for
   * each request, like `fence`). The lookup judges the name before the request and the network stack looks it up again for the request, so only the address
   * the answer came from says where it connected. A node on `local` is not judged: it is an address typed as numbers.
   */
  readonly connections: ConnectionCheck
}

export interface NodeFetchOptions {
  readonly address: NodeAddress & { ok: true }
  readonly roads: Roads
  /** The token of the node, read for each request and never kept here. */
  readonly token: () => Promise<string | undefined>
  /** How long a request may take when its caller names no sooner end. */
  readonly deadlineMs: number
  /** Told, by kind alone, each time an answer was cancelled or a request not made for where a name connects. */
  readonly cancelled: (kind: CancelKind) => void
  readonly maxAnswerBytes?: number
  readonly now?: () => number
}

/** Why a request was not made, or its answer not read. Its message is fixed text: it names neither the address nor the token. */
export class NodeRefused extends Error {
  override readonly name = 'NodeRefused'
  constructor (readonly kind: 'elsewhere' | 'inside' | 'unresolved' | CancelKind) {
    super(REFUSED_WORDS[kind])
  }
}

const REFUSED_WORDS: Readonly<Record<NodeRefused['kind'], string>> = {
  elsewhere: 'a request for another address than the node\'s was not made',
  inside: 'the name of the node was not trusted, so nothing was sent',
  unresolved: 'the name of the node was not trusted, so nothing was sent',
  'connected-inside': 'the name of the node connected to this computer or a local network, so its answer was not read',
  unobserved: 'where the name of the node connected could not be told, so its answer was not read',
  proxy: 'the proxy for the name of the node is on this computer or a local network, so nothing was sent'
}

/** How long a name judged to lead nowhere inside is trusted before it is looked up again. */
const REACH_MEMORY_MS = 30_000

export function createNodeFetch (options: NodeFetchOptions): NodeFetch {
  const { address, roads, deadlineMs } = options
  const base = new URL(address.url)
  const now = options.now ?? Date.now
  const judgedRoute = connectionChecked(roads.route, roads.connections)
  let trustedUntil = 0

  async function judged (): Promise<void> {
    if (address.road === 'local' || now() < trustedUntil) return
    const refusal = await reachRefusal(address, roads.fence())
    if (refusal !== undefined) throw new NodeRefused(refusal)
    trustedUntil = now() + REACH_MEMORY_MS
  }

  /** What the road threw, as the caller sees it: an answer the connection judged is a refusal by kind, and a name that connected inside is looked up again before it is trusted. */
  function refusalOf (error: unknown): NodeRefused | undefined {
    const kind = error instanceof ConnectedInside ? error.outcome : error instanceof ProxyInside ? error.outcome : undefined
    if (kind === undefined) return undefined
    trustedUntil = 0
    options.cancelled(kind)
    return new NodeRefused(kind)
  }

  return async (url, init = {}) => {
    const target = new URL(url)
    if (target.origin !== base.origin) throw new NodeRefused('elsewhere')
    await judged()
    const token = await options.token()
    const headers = new Headers(init.headers)
    headers.delete('authorization')
    if (token !== undefined) headers.set('authorization', bearer(token))
    const local = address.road === 'local'
    // A node's answer is never taken from a cache: a cached answer carries no report of the address it came from.
    const asked: RequestInit = { ...init, headers, redirect: 'manual', ...(local ? {} : { cache: 'no-store' as const }), signal: withinTime(init.signal, deadlineMs) }
    let response: Response
    try {
      response = await (local ? roads.local : judgedRoute)(url, asked)
    } catch (error) {
      const refusal = refusalOf(error)
      if (refusal !== undefined) throw refusal
      const reason = error instanceof Error ? error : new Error('the node could not be reached')
      // The failure is rethrown with the token taken out of its words and the address left to the caller to mask.
      const clean = new Error(scrubbed(reason.message, token))
      clean.name = reason.name
      throw clean
    }
    return cappedAnswer(response, options.maxAnswerBytes)
  }
}
