// The road a read takes while the name relay runs. A proxy that looks the name up again would answer the fence's check with a public address and the
// request's own lookup with one on this computer, so the request is made to the address that was judged: the relay looks the name up once, the fence judges
// every address that comes back, and the request is made through the pinned endpoint, which connects to the address pinned for the host and port and to nothing
// else. Each hop of a read, a redirect included, is looked up and pinned before it is sent. Electron-free: the relay's lookup, the endpoint and the request in
// the session pointed at it are handed in by `../../standards/install-web-fetch.ts`.
import { canonicalAddress, isPublicUnicast } from '../../../broker/policy/address.js'
import type { PinnedEndpoint } from '../name-relay/pinned-endpoint.js'
import type { RelayHostLookup } from '../name-relay/relay-lookup.js'
import type { OwnFetch } from '../own-requests.js'
import { ConnectedInside, ReachRefused, watchPinned } from './connection-watch.js'

export interface PinnedRoadDeps {
  /** The relay's lookup, or undefined while the relay does not run. */
  readonly lookup: () => RelayHostLookup | undefined
  /** The endpoint the callers in main share, or undefined while the relay does not run. */
  readonly endpoint: () => Promise<PinnedEndpoint> | undefined
  /** A `fetch` whose request is made in the session pointed at `endpoint`. */
  readonly through: (endpoint: PinnedEndpoint) => Promise<OwnFetch>
}

/** One read's use of the road: it keeps the addresses it looked up, so a request is made to an address its own fence judged. */
export interface PinnedRead {
  /** The relay's addresses for `name`, kept for the pin of the request that follows, asked as for the page's `scheme` (https unless a caller reads over http); undefined while the relay does not run, when the caller keeps its own lookup. */
  readonly lookup: (name: string, scheme?: 'http' | 'https') => Promise<readonly string[]> | undefined
  /** Pins the host and port of `url` to the address that was judged for it and makes the request there. Sends nothing for a name no lookup of this read judged. */
  readonly send: OwnFetch
}

export interface PinnedRoad {
  /** Whether the relay runs now, so a request leaves by this road. */
  readonly runs: () => boolean
  readonly forRead: () => PinnedRead
}

/** The host of a URL as the fence names it: no brackets, no trailing dot. */
const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '')

export function createPinnedRoad (deps: PinnedRoadDeps): PinnedRoad {
  return {
    runs: () => deps.lookup() !== undefined,
    forRead () {
      const found = new Map<string, readonly string[]>()

      /** The one address `host` is read at: the literal itself, or the first of the addresses this read looked up, every one of which must be public. */
      function addressFor (host: string): string {
        if (canonicalAddress(host) !== null) {
          if (!isPublicUnicast(host)) throw new ReachRefused('inside')
          return host
        }
        const addresses = found.get(host) ?? []
        const [first] = addresses
        if (first === undefined) throw new ReachRefused('unresolved')
        if (!addresses.every((address) => isPublicUnicast(address))) throw new ReachRefused('inside')
        return first
      }

      return {
        lookup (name, scheme = 'https') {
          const relay = deps.lookup()
          if (relay === undefined) return undefined
          return relay(name, `${scheme}://${name}/`).then((addresses) => { found.set(name, addresses); return addresses })
        },
        async send (url, init) {
          const target = new URL(url)
          const host = hostOf(target)
          const port = target.port === '' ? (target.protocol === 'http:' ? 80 : 443) : Number(target.port)
          const endpoint = await deps.endpoint()?.catch(() => undefined)
          if (endpoint === undefined) throw new ReachRefused('unresolved')
          const address = addressFor(host)
          const request = await deps.through(endpoint)
          try {
            endpoint.pin(host, port, address)
          } catch {
            throw new ReachRefused('unresolved')
          }
          const watch = watchPinned(endpoint, host, port, address)
          try {
            const response = await request(url, init)
            if (watch.moved()) {
              await response.body?.cancel().catch(() => undefined)
              throw new ConnectedInside('connected-inside')
            }
            return response
          } finally {
            watch.stop()
          }
        }
      }
    }
  }
}
