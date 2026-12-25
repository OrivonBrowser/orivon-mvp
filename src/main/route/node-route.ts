// DNS-over-HTTPS through a route: the lookup of a route that has no name resolution of its own (`src/main/route/route-providers.ts`). Every connection goes through the
// route (a SOCKS5 server or a tunnel integration), the endpoint's name is left unresolved for the route to resolve, and none goes through this computer's own sockets or resolver.

import { connect as tlsConnect } from 'node:tls'
import type { ConnectionOptions } from 'node:tls'
import type { RouteProvider } from '../../broker/route/provider.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import { systemRoots } from '../../protocols/system-roots.js'
import type { SystemRoots } from '../../protocols/system-roots.js'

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
 * handshake's round trips are paid once. The system's roots are trusted as well as Node's list, for this connection alone: a
 * proxy or antivirus that inspects HTTPS answers with a certificate only the system knows, and `tls.ca` given means only that.
 */
export function routedFetch (source: RouteSource, tls: ConnectionOptions = {}, handshakeMs = HANDSHAKE_MS, roots: Pick<SystemRoots, 'context'> = systemRoots): WebFetch {
  const trust = async (): Promise<ConnectionOptions> => {
    const context = tls.ca === undefined && tls.secureContext === undefined ? await roots.context() : undefined
    return context === undefined ? tls : { ...tls, secureContext: context }
  }
  // A refusal is otherwise read as a name that does not resolve; one line for each reason says which it is.
  const said = new Set<string>()
  const report = (host: string, error: unknown): void => {
    const code = (error as { code?: unknown }).code
    if (typeof code !== 'string' || !/CERT|ISSUER|SIGNATURE/u.test(code) || said.has(`${host} ${code}`)) return
    said.add(`${host} ${code}`)
    console.warn(`[route] the certificate of ${host} was refused: ${code}`)
  }
  // Loaded at the first lookup: a start of the browser does not wait for it, and a route nothing asks through never does.
  const load = async (): Promise<{ request: typeof import('undici').fetch, dispatcher: import('undici').Agent }> => {
    const undici = await import('undici')
    const dispatcher = new undici.Agent({
      connections: 2,
      keepAliveTimeout: 60_000,
      connect: (options, callback) => {
        const host = (options as { hostname?: string }).hostname ?? ''
        const port = Number((options as { port?: string | number }).port) || 443
        Promise.all([source().then(async (provider) => await provider.connect(host, port, AbortSignal.timeout(DIAL_DEADLINE_MS))), trust()]).then(([carrier, trusted]) => {
          const secure = tlsConnect({ ...trusted, socket: carrier, servername: host, ALPNProtocols: ['http/1.1'] })
          // A tunnel that stalls in the middle of the handshake would otherwise leave the connection pending for ever, and with it every lookup.
          const late = setTimeout(() => { secure.destroy(new Error('the TLS handshake through the tunnel took too long')) }, handshakeMs)
          secure.once('secureConnect', () => { clearTimeout(late); callback(null, secure) })
          secure.once('error', (error) => { clearTimeout(late); secure.destroy(); carrier.destroy(); report(host, error); callback(error, null) })
        }, (error: unknown) => { callback(error instanceof Error ? error : new Error(String(error)), null) })
      }
    })
    return { request: undici.fetch, dispatcher }
  }
  let loaded: ReturnType<typeof load> | undefined
  return async (url, init) => {
    loaded ??= load().catch((error: unknown) => { loaded = undefined; throw error })
    const { request, dispatcher } = await loaded
    return await (request(url, { ...init, dispatcher } as Parameters<typeof request>[1]) as unknown as Promise<Response>)
  }
}
