// The fetch a reader is given for a row another integration brought with an `endpoint` (`CallRow.endpoint`): the only way that call reaches that server. The reader holds
// no grant for it. The request is held here, in core, to the one origin the row declared, to a path (never an address of its own), to a method that reads, and to a few
// headers that carry no identity; the fence of `endpoint-fence.ts` then judges the address and makes the request on the transport of the call's route, and a redirect is refused.
// It is sent for the integration that declared the server, not for the reader: that integration must run (a row of one that is off or removed answers `unavailable`), and each
// request is counted to it (`RowOwner.meter`), so a reader cannot spend a server's allowance beyond what that integration's own requests may.
import { fail } from '../../broker/errors.js'
import type { CallRow } from '../../contracts/index.js'
import { EgressRefused } from '../../protocols/verifier-host/egress.js'
import { endpointOrigin, fencedEndpoint } from '../../protocols/verifier-host/endpoint-fence.js'
import type { EndpointTransport } from '../../protocols/verifier-host/endpoint-fence.js'

/**
 * The headers a reader may send to the server of a row: what names the bytes wanted, never who asks or what the person holds. Any other is dropped. A validator (`if-none-match`) is not
 * one: the answer it asks for is a 304, a 3xx, which the fence refuses as it does a redirect, and the reader holds no copy to be told is current.
 */
const ALLOWED_HEADERS: readonly string[] = ['accept', 'range']
/** A path the server of a row is asked for: from the root, printable, no control or white space, and no fragment. */
const PATH = /^\/[\x21-\x7e]{0,2047}$/

export type RowEndpoint = NonNullable<CallRow['endpoint']>

/** The integration that declared the server, as the fetch needs to know it. */
export interface RowOwner {
  /** Whether it runs now: its row is on and not removed or revoked. Read at every request. */
  readonly runs: () => boolean
  /** Counts one request to it and says whether it may be sent now: the request is the integration's, and is held to the rate its own requests are. */
  readonly meter: () => boolean
}

export interface RowEndpointOptions {
  /** Test builds only: a server on this computer is allowed (`loopbackAllowed`). */
  readonly allowLoopback: boolean
  /** The call's own signal, so a call that is no longer wanted stops its request. */
  readonly signal?: AbortSignal
  readonly owner: RowOwner
}

/**
 * The `endpoint` of the call's row: the name and origin the row's own integration declared, and a `fetch` that reaches that origin and no other, over `transport`, which is
 * the route the load travels (asked at each request, since a route's front may change). Undefined when `origin` is not an origin an endpoint may be, so the call is told of no
 * way to the server.
 */
export function rowEndpointOf (declared: { readonly name: string, readonly origin: string }, transport: EndpointTransport | (() => Promise<EndpointTransport>), options: RowEndpointOptions): RowEndpoint | undefined {
  const origin = endpointOrigin(declared.origin)
  if (origin === undefined) return undefined
  const { owner } = options
  return {
    name: declared.name,
    origin,
    fetch: async (path, init) => {
      if (typeof path !== 'string' || !PATH.test(path) || path.includes('#')) throw new EgressRefused(`${declared.name} may be asked only for a path on its own server`)
      const method = init?.method ?? 'GET'
      if (method !== 'GET' && method !== 'HEAD') throw new EgressRefused(`${declared.name} may be asked only to read`)
      const headers: Record<string, string> = {}
      for (const [name, value] of Object.entries(init?.headers ?? {})) if (ALLOWED_HEADERS.includes(name.toLowerCase()) && typeof value === 'string') headers[name.toLowerCase()] = value
      if (!owner.runs()) throw fail('unavailable', `${declared.name} is not on, so its server is not asked`)
      if (!owner.meter()) throw fail('limit', `${declared.name} is asked too often`)
      const reach = fencedEndpoint(origin, typeof transport === 'function' ? await transport() : transport, { allowLoopback: options.allowLoopback, label: `the installed source ${declared.name}` })
      return await reach(`${origin}${path}`, { method, headers, signal: options.signal ?? new AbortController().signal })
    }
  }
}
