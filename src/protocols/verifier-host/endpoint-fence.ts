// The fence an endpoint an installed integration chose passes before the host asks it for anything: the address a Data gathering
// declaration names is a server the person's browser would otherwise reach on a stranger's word, so it is held to what a CCIP-Read
// URL is held to (url-fence.ts) and to the one origin it was declared with. Rationale: README.md's Design notes.

import { EgressRefused, allowlisted } from './egress.js'
import type { WebFetch } from './egress.js'
import type { Fetch } from '../gateways/gateways.js'
import type { DirectFetch } from './direct-fetch.js'
import { checkUrl } from './url-fence.js'
import type { FenceHost } from './url-fence.js'

/** How the host reaches an endpoint: the routes of a CCIP-Read request, which the same fence guards. */
export interface EndpointTransport extends FenceHost {
  /** The ordinary path, over Electron's `net`, resolving the name again at connect time: used only when a proxy must keep doing the resolving (`direct` false). */
  readonly fetch: WebFetch
  /** Dials the address the fence checked, with TLS checked against the real name, and follows no redirect. Used only when `direct` is true. */
  readonly directFetch: DirectFetch
  /** No proxy applies, so the address the fence checked is the one dialled (a snapshot taken when the host started). */
  readonly direct: boolean
}

export interface EndpointOptions {
  /** Test builds only: an endpoint on this computer is allowed, on any port. A private or link-local address stays refused. */
  readonly allowLoopback: boolean
  /** Who is refused in a message: "<label> may not reach <origin>". */
  readonly label: string
}

/** The origin `raw` names when it is something a declaration may offer as an endpoint: `https:`, no credentials, and nothing after the host and port. */
export function endpointOrigin (raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !URL.canParse(raw)) return undefined
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return undefined
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || raw.includes('?') || raw.includes('#')) return undefined
  return url.origin
}

/**
 * A fetch that reaches `endpoint` and nothing else, and follows no redirect. Each request passes the fence first: https on the default port,
 * every address the name has public unicast, no host that only means something on a local network, no protocol host of this browser. Where no
 * proxy applies the request is dialled at the address the fence checked, so a resolver cannot answer differently afterwards.
 */
export function fencedEndpoint (endpoint: string, transport: EndpointTransport, options: EndpointOptions): Fetch {
  const origin = endpointOrigin(endpoint)
  if (origin === undefined) throw new Error(`${endpoint} is not an origin an endpoint may be`)
  const policy = { scheme: 'https', ports: ['443'], ...(options.allowLoopback && { allowLoopback: true }) } as const
  const { fetch, directFetch, direct } = transport
  return async (url, init) => {
    if (!URL.canParse(url) || new URL(url).origin !== origin) throw new EgressRefused(`${options.label} may not reach ${URL.canParse(url) ? new URL(url).origin : url}`)
    const check = await checkUrl(url, transport, policy)
    if (!check.ok) throw new EgressRefused(check.refusal)
    const send: WebFetch = direct && check.byFront !== true
      ? async (target, request) => await directFetch(target, request, check.addresses)
      : async (target, request) => await fetch(target, request)
    return await allowlisted([origin], send, options.label)(url, init)
  }
}
