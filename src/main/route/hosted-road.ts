// The way a request to a hosted service the person named leaves: a model provider, the sign-in service of a plan, a pinning service. The request carries the
// person's key or token, so it goes only to a public address. A name is looked up first, by the resolver the request will use, and nothing is sent when it leads
// to this computer or a local network; the browser then reports the address each response came from, and a response from any other than a public address is
// cancelled unread. Both are the page reader's and the Swarm node's watch (`../standards/web-fetch/connection-watch.ts`), here with a lookup before the request.
// A server on this computer or a home network is not reached by this road: the person typed its address, and `createLocalRpcFetch` dials it. Electron-free: what
// reports an address, the road of a request and the lookup are handed in by `install-hosted-roads.ts`.
import type { FenceHost } from '../../protocols/verifier-host/url-fence.js'
import { ConnectedInside, connectionChecked, ProxyInside, ReachRefused } from '../standards/web-fetch/connection-watch.js'
import type { ConnectLedger } from '../standards/web-fetch/connection-watch.js'
import type { ReadRoad } from '../standards/web-fetch/proxy-road.js'
import { checkReach } from '../standards/web-fetch/target.js'
import type { OwnFetch } from './own-requests.js'

/** The hosted roads there are, as a report names them. */
export const ROAD_NAMES = ['models', 'sign-in', 'pinning'] as const
export type RoadName = typeof ROAD_NAMES[number]

/**
 * Why a request was refused. `inside`: the name leads to this computer or a local network when it is looked up. `unresolved`: the lookup failed. `connected-inside` and
 * `unobserved`: the response came from such an address, or the browser could not say. `proxy`: the proxy the request would leave by is on this computer or a local network.
 */
export const REFUSAL_REASONS = ['inside', 'unresolved', 'connected-inside', 'unobserved', 'proxy'] as const
export type RefusalReason = typeof REFUSAL_REASONS[number]

const REFUSED_WORDS: Readonly<Record<RefusalReason, string>> = {
  inside: 'the name of the server leads to this computer or a local network, so nothing was sent',
  unresolved: 'the name of the server could not be looked up, so nothing was sent',
  'connected-inside': 'the name of the server connected to this computer or a local network, so its answer was not used',
  unobserved: 'where the name of the server connected could not be told, so its answer was not used',
  proxy: 'the proxy for the name of the server is on this computer or a local network, so nothing was sent'
}

/** A request was not made, or its answer not used, for where its server is. Its message is fixed text: it names neither the address, the name nor the credential. */
export class HostedRefused extends Error {
  override readonly name = 'HostedRefused'
  constructor (readonly reason: RefusalReason) {
    super(REFUSED_WORDS[reason])
  }
}

export interface HostedRoadOptions {
  /** The person's route (`ownFetch`), which sends the request. */
  readonly send: OwnFetch
  /** The browser's reports of the address each response came from, and the road each request leaves by (asked for each request). */
  readonly ledger: ConnectLedger
  readonly road: (url: string) => Promise<ReadRoad>
  /** The lookup a name is judged with, read at each use: whether a tunnel carries the request changes with the person's setting. */
  readonly fence: () => FenceHost
  /** Told, by reason alone, each time a request was refused. */
  readonly refused: (reason: RefusalReason) => void
}

/** Why `error` is a refusal, or undefined for any other failure. */
function reasonOf (error: unknown): RefusalReason | undefined {
  if (error instanceof ConnectedInside) return error.outcome
  if (error instanceof ProxyInside) return error.outcome
  if (error instanceof ReachRefused) return error.outcome
  return undefined
}

/**
 * `send`, held to a public address. The lookup judges the name before anything is sent; the address each response came from is judged before it is handed on, since
 * the network stack looks the name up again for the request. The answer is never taken from a cache, which carries no report of where it came from.
 * No browser API reports the address a request connects to before its first byte is written, so a name that changes between the lookup and the connection is reached
 * once and its answer is not used; README.md's Design notes say what that leaves.
 */
export function hostedRoad ({ send, ledger, road, fence, refused }: HostedRoadOptions): OwnFetch {
  const watched = connectionChecked(send, {
    ledger,
    road,
    reach: async (url) => {
      const target = new URL(url)
      const checked = await checkReach(target, fence(), target.port === '' ? [] : [target.port])
      return checked.ok ? undefined : checked.refusal
    }
  })
  return async (url, init) => {
    try {
      return await watched(url, { ...init, cache: 'no-store' })
    } catch (error) {
      const reason = reasonOf(error)
      if (reason === undefined) throw error
      refused(reason)
      throw new HostedRefused(reason)
    }
  }
}

/** How many requests each hosted road refused, by reason: what `orivon://report` states. Counts only, never a name or an address. */
export class RefusalCounts {
  readonly #counts: Record<RoadName, Partial<Record<RefusalReason, number>>> = { models: {}, 'sign-in': {}, pinning: {} }

  record (road: RoadName, reason: RefusalReason): void {
    this.#counts[road][reason] = (this.#counts[road][reason] ?? 0) + 1
  }

  /** The counts above zero, by road: a reason that never happened is absent. */
  reading (): Readonly<Record<RoadName, Readonly<Record<string, number>>>> {
    return { models: { ...this.#counts.models }, 'sign-in': { ...this.#counts['sign-in'] }, pinning: { ...this.#counts.pinning } } as Record<RoadName, Record<string, number>>
  }
}
