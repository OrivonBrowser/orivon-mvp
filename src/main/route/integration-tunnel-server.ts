// The loopback SOCKS5 server through which the traffic routed to a third-party tunnel integration travels, and the route provider
// that signs in to it. The server is ./socks-server.ts; its streams and datagram channels come from the integration's host over the
// tunnel bridge. It listens on loopback only and takes one password, a secret
// made for this run, so another program on this computer is never carried; the user name each stream signs in with is the isolation
// name the route made for its identity, and what the integration is told of it is a token keyed again under the profile's secret
// with the integration's principal, so two tunnel integrations never see the same token and no token names an origin.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { RouteProvider } from '../../broker/route/provider.js'
import { createSocks5Provider } from '../../broker/route/socks5.js'
import type { RouteTarget } from '../../broker/route/table.js'
import { nodePort, renewNodePort } from '../verifier/loopback-port.js'
import { startSocksServer } from './socks-server.js'
import type { Lease, TcpStream, UdpChannel } from './socks-server.js'

/**
 * The route target that stands for the active third-party tunnel. It names no address, because the server's port is new at each
 * start: the provider of a route to it asks for the address at each use.
 */
export const INTEGRATION_TUNNEL_TARGET: RouteTarget = { host: 'integration-tunnel.invalid', port: 0 }

export function isIntegrationTunnelTarget (target: RouteTarget): boolean {
  return target.host === INTEGRATION_TUNNEL_TARGET.host && target.port === INTEGRATION_TUNNEL_TARGET.port
}

/** The SOCKS5 provider's own limit over the server: a connection may take as long as the server and the bridge give a stream to open. */
export const INTEGRATION_CONNECT_TIMEOUT_MS = 107_000

/** How long the server lets one open take, counted from before the host is acquired: the host start, the provide wait and the bridge's open timeout fit, and the provider's own limit above is longer. */
export const INTEGRATION_SERVER_CONNECT_TIMEOUT_MS = 105_000

/** How long the broker lets one connection of a routed identity take, where the direct dial gets 30 s: the stream opens in the integration. */
export const INTEGRATION_DIAL_BUDGET_MS = 110_000

export interface IntegrationTunnelEndpoint {
  readonly port: number
  /** The password every client must send; made fresh for each start. */
  readonly secret: string
  /** Set when the tunnel declares that it carries datagrams; a provider of one without refuses them itself. */
  readonly datagrams?: true
}

export interface IntegrationTunnelServer extends IntegrationTunnelEndpoint {
  close: () => Promise<void>
}

/**
 * What the integration is told of the identity a stream belongs to: a keyed hash of the user name the route signed in with and of
 * the integration's principal, under a secret of the profile. The same for every stream of one identity, different between
 * identities and between tunnel integrations, and neither the user name nor an origin can be read back from it.
 */
export function isolationToken (profileSecret: Uint8Array, principal: Principal, userName: string): string {
  return createHmac('sha256', profileSecret).update(`tunnel isolation\n${principal}\n${userName}`).digest('hex').slice(0, 32)
}

/** Opens one stream through the integration's tunnel to `host:port` for the identity `isolation` names. */
export type OpenThrough = (host: string, port: number, isolation: string, signal: AbortSignal) => Promise<TcpStream>

/** Opens one datagram channel through the integration's tunnel for the identity `isolation` names. */
export type OpenDatagrams = (isolation: string, signal: AbortSignal) => Promise<UdpChannel>

export interface IntegrationTunnelServerDeps {
  readonly principal: Principal
  /** The secret of the profile the SOCKS5 user names are made under (`isolation-secret.ts`). */
  readonly profileSecret: Uint8Array
  readonly openThrough: OpenThrough
  /** Left out, datagrams are refused. */
  readonly openDatagrams?: OpenDatagrams
  /** A port to listen on; any free one when left out. */
  readonly port?: number
}

export async function startIntegrationTunnelServer (deps: IntegrationTunnelServerDeps): Promise<IntegrationTunnelServer> {
  const secret = randomBytes(32).toString('hex')
  const server = await startSocksServer(deps.port ?? 0, {
    secret,
    connectTimeoutMs: INTEGRATION_SERVER_CONNECT_TIMEOUT_MS,
    acquire: async (userName): Promise<Lease> => {
      const isolation = isolationToken(deps.profileSecret, deps.principal, userName)
      const waiting = new AbortController()
      return {
        tunnel: {
          connectTcp: async (host, port) => await deps.openThrough(host, port, isolation, waiting.signal),
          bindUdp: async () => {
            if (deps.openDatagrams === undefined) throw fail('denied', 'this tunnel integration carries no datagrams')
            return await deps.openDatagrams(isolation, waiting.signal)
          }
        },
        // Nothing waits on the signal once the stream is open; it only ends an open the client no longer wants.
        release: () => { waiting.abort() }
      }
    }
  })
  return { port: server.port, secret, close: server.close }
}

/**
 * `startIntegrationTunnelServer` on a port the browser holds as its own, so an app's loopback grant and a
 * page's request are kept off a port in `heldNodePorts` (T12). Each start takes a new port, so a port that was taken meanwhile is never reused.
 */
export function startOnHeldPort (start: typeof startIntegrationTunnelServer = startIntegrationTunnelServer): typeof startIntegrationTunnelServer {
  return async (deps) => {
    const name = `integration-tunnel:${createHash('sha256').update(deps.principal).digest('hex')}`
    renewNodePort(name)
    return await start({ ...deps, port: nodePort(name) })
  }
}

/**
 * The route provider of an identity routed through the active third-party tunnel: the SOCKS5 provider at the server's current port,
 * signed in with the identity's isolation user name and the server's secret. The server may not be running yet, or may have
 * restarted on another port, so each use asks for its address first; a tunnel that cannot run is a refusal, never a direct dial.
 */
export function createIntegrationTunnelProvider (tunnels: { endpoint: () => Promise<IntegrationTunnelEndpoint> }, userId: string): RouteProvider {
  const through = async (datagrams = false): Promise<RouteProvider> => {
    let where: IntegrationTunnelEndpoint
    try {
      where = await tunnels.endpoint()
    } catch (error) {
      throw fail('unreachable', error instanceof Error ? error.message : 'the tunnel integration is not available')
    }
    if (datagrams && where.datagrams !== true) throw fail('denied', 'this tunnel integration carries no datagrams')
    return createSocks5Provider({ host: '127.0.0.1', port: where.port, credentials: { userId, password: where.secret }, timeoutMs: INTEGRATION_CONNECT_TIMEOUT_MS })
  }
  return {
    dialBudgetMs: INTEGRATION_DIAL_BUDGET_MS,
    connect: async (host, port, signal) => await (await through()).connect(host, port, signal),
    udp: async (signal) => {
      const provider = await through(true)
      if (provider.udp === undefined) throw fail('denied', 'this tunnel integration carries no datagrams')
      return await provider.udp(signal)
    }
  }
}

export interface IntegrationTunnelsDeps {
  readonly profileSecret: Uint8Array
  /** Opens a stream through the tunnel of `principal`, starting its host when none runs. */
  readonly openThrough: (principal: Principal, host: string, port: number, isolation: string, signal: AbortSignal) => Promise<TcpStream>
  /** Opens a datagram channel through the tunnel of `principal`, starting its host when none runs. */
  readonly openDatagrams?: (principal: Principal, isolation: string, signal: AbortSignal) => Promise<UdpChannel>
  /** Whether the tunnel of `principal` declares that it carries datagrams. */
  readonly carriesDatagrams?: (principal: Principal) => boolean
  /** Whether `principal` is an installed tunnel integration that holds its grant now. Read at each ask, never kept. */
  readonly canRun: (principal: Principal) => boolean
  /** Starts the server of one integration; left out, on a port the browser holds as its own (`startOnHeldPort`). */
  readonly startServer?: typeof startIntegrationTunnelServer
}

/** The servers of the tunnel integrations that carry something now: one per integration, started by the first ask. */
export interface IntegrationTunnels {
  /** Where the server of `principal` listens now. Rejects `unreachable` for an integration that cannot run. */
  endpoint: (principal: Principal) => Promise<IntegrationTunnelEndpoint>
  /** Closes the server of `principal`, with every connection it carries; the next ask starts a new one on another port and secret. */
  stop: (principal: Principal) => Promise<void>
  /** Closes the server of every integration `stopped` answers true for. */
  stopWhere: (stopped: (principal: Principal) => boolean) => Promise<void>
  stopAll: () => Promise<void>
  /** The integrations whose server runs or starts now. */
  running: () => readonly Principal[]
}

export function createIntegrationTunnels (deps: IntegrationTunnelsDeps): IntegrationTunnels {
  const start = deps.startServer ?? startOnHeldPort()
  const servers = new Map<Principal, Promise<IntegrationTunnelServer>>()

  async function stop (principal: Principal): Promise<void> {
    const running = servers.get(principal)
    if (running === undefined) return
    servers.delete(principal)
    try {
      await (await running).close()
    } catch {
      // A server that did not start has nothing to close.
    }
  }

  return {
    endpoint: async (principal) => {
      if (!deps.canRun(principal)) throw fail('unreachable', 'this tunnel integration cannot run now')
      const openDatagrams = deps.openDatagrams
      let running = servers.get(principal)
      if (running === undefined) {
        const made = start({ principal, profileSecret: deps.profileSecret, openThrough: async (host, port, isolation, signal) => await deps.openThrough(principal, host, port, isolation, signal), ...(openDatagrams === undefined ? {} : { openDatagrams: async (isolation: string, signal: AbortSignal) => await openDatagrams(principal, isolation, signal) }) })
        running = made
        servers.set(principal, made)
        made.catch(() => { if (servers.get(principal) === made) servers.delete(principal) })
      }
      const { port, secret } = await running
      return { port, secret, ...(deps.carriesDatagrams?.(principal) === true ? { datagrams: true as const } : {}) }
    },
    stop,
    stopWhere: async (stopped) => { await Promise.all([...servers.keys()].filter(stopped).map(async (principal) => { await stop(principal) })) },
    stopAll: async () => { await Promise.all([...servers.keys()].map(async (principal) => { await stop(principal) })) },
    running: () => [...servers.keys()]
  }
}
