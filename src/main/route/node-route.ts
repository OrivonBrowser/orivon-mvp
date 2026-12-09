// DNS-over-HTTPS through a route: the lookup of a route that has no name resolution of its own (`src/main/route/route-providers.ts`). Every connection goes through the
// route (a SOCKS5 server or a tunnel integration), the endpoint's name is left unresolved for the route to resolve, and none goes through this computer's own sockets or resolver.

import { connect as tlsConnect } from 'node:tls'
import type { ConnectionOptions } from 'node:tls'
import { Agent, fetch as undiciFetch } from 'undici'
import type { RouteProvider } from '../../broker/route/provider.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'

/** Where the route is now. Asked at every use, because the tunnel's process can restart on another port; it rejects when there is no route, and nothing then falls back to a direct socket. */
export type RouteSource = () => Promise<RouteProvider>

/** One connect through a tunnel that is still coming up can take most of a minute. */
const DIAL_DEADLINE_MS = 60_000
/** A TLS handshake to a DNS-over-HTTPS endpoint through the tunnel. */
const HANDSHAKE_MS = 40_000
/** A DNS-over-HTTPS query through a tunnel that is slow to answer: a TLS handshake takes several round trips of about a second each. */
export const ROUTED_QUERY_TIMEOUT_MS = 40_000

/**
 * HTTPS through the route, for DNS-over-HTTPS lookups: the connection is a `CONNECT` through the tunnel to the
 * endpoint's name (the tunnel's side resolves it), and the certificate is checked for that name. Connections are kept, so the
 * handshake's round trips are paid once.
 */
export function routedFetch (source: RouteSource, tls: ConnectionOptions = {}, handshakeMs = HANDSHAKE_MS): WebFetch {
  const agent = new Agent({
    connections: 2,
    keepAliveTimeout: 60_000,
    connect: (options, callback) => {
      const host = (options as { hostname?: string }).hostname ?? ''
      const port = Number((options as { port?: string | number }).port) || 443
      source().then(async (provider) => await provider.connect(host, port, AbortSignal.timeout(DIAL_DEADLINE_MS))).then((carrier) => {
        const secure = tlsConnect({ ...tls, socket: carrier, servername: host, ALPNProtocols: ['http/1.1'] })
        // A tunnel that stalls in the middle of the handshake would otherwise leave the connection pending for ever, and with it every lookup.
        const late = setTimeout(() => { secure.destroy(new Error('the TLS handshake through the tunnel took too long')) }, handshakeMs)
        secure.once('secureConnect', () => { clearTimeout(late); callback(null, secure) })
        secure.once('error', (error) => { clearTimeout(late); secure.destroy(); carrier.destroy(); callback(error, null) })
      }, (error: unknown) => { callback(error instanceof Error ? error : new Error(String(error)), null) })
    }
  })
  return async (url, init) => await (undiciFetch(url, { ...init, dispatcher: agent } as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>)
}
