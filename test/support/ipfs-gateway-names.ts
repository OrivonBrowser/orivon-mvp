// How a spec puts a fixture gateway in front of the IPFS reader. The reader reaches the public gateways and the name service only through the `https.connect` patterns its
// declaration lists (`src/packages/ipfs/integration/declaration.ts`), so a fixture answers under those real names: it serves the same answers over HTTPS with a certificate for
// them (`named`, test/apps/ipfs-gateway/gateway.mjs), and the launch environment trusts that certificate and maps each declared `host:port` to the loopback port the fixture
// listens on (`ORIVON_TEST_INTEGRATION_SERVERS`, test/support/integration-servers.ts). The shell still dials the declared name, so the handshake and the certificate check are the
// real ones. A declared name no fixture stands for is mapped to a port nothing listens on, so it is a gateway that is down and never a live one. Not *.test.ts, so vitest does not
// collect it as a suite.
import { GATEWAYS, NAME_SERVICES } from '../../src/packages/ipfs/integration/declaration.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { serverIdentity } from './integration-servers.js'
import type { ServerIdentity } from './integration-servers.js'

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>

/** A loopback port nothing listens on: a gateway the connection to which is refused. */
export const DEAD_PORT = 1

const serverOf = (origin: string): string => `${new URL(origin).hostname}:443`

/** The `host:port` each declared gateway holds a pattern for, in the order the reader asks them. */
export const GATEWAY_SERVERS: readonly string[] = GATEWAYS.map(serverOf)
/** The `host:port` of the services the reader asks for an IPNS record after the gateways. */
export const NAME_SERVICE_SERVERS: readonly string[] = NAME_SERVICES.map(serverOf)

/** The host names of the declared gateways, in the order the reader asks them: what a tunnel records as the destination of a read of IPFS blocks. */
export const GATEWAY_HOSTS: readonly string[] = GATEWAY_SERVERS.map((server) => server.replace(/:\d+$/, ''))
/** The first declared gateway's host. */
export const READER_HOST: string = GATEWAY_HOSTS[0] ?? ''

let shared: ServerIdentity | undefined
/** The HTTPS port of each gateway `startNamedGateway` started, by its plain `url`: what a spec that holds only the address finds the gateway by. */
const httpsPortOf = new Map<string, number>()

/** The one certificate of the process, valid for every name the reader declares; its files are removed when the process ends. */
export function gatewayIdentity (): ServerIdentity {
  if (shared === undefined) {
    shared = serverIdentity([...GATEWAY_SERVERS, ...NAME_SERVICE_SERVERS].map((server) => server.replace(/:\d+$/, '')))
    process.once('exit', () => { shared?.close() })
  }
  return shared
}

/** A fixture gateway that also answers over HTTPS under the declared names. `url` stays the plain loopback address, for what reads it directly (the DNS answers of `ORIVON_TEST_DOH`, a request a spec makes itself). */
export async function startNamedGateway (...[sites, options]: Parameters<typeof startFixtureGateway>): Promise<Gateway> {
  const gateway = await startFixtureGateway(sites, { ...options, named: gatewayIdentity() })
  if (gateway.tlsPort !== undefined) httpsPortOf.set(gateway.url, gateway.tlsPort)
  return gateway
}

/**
 * The launch environment under which the reader reads `gateways`, in the order given as the order it asks the declared gateways: the first stands for the first declared
 * name, and so on. A declared name beyond the ones given, and the name services, are refused connections. The fixtures must have been started with `startNamedGateway`; one may be given by its `url`.
 */
export function ipfsGatewayEnv (...gateways: ReadonlyArray<Gateway | string>): Record<string, string> {
  return gatewayEnvOf(gateways.map((gateway) => {
    const port = typeof gateway === 'string' ? httpsPortOf.get(gateway) : gateway.tlsPort
    if (port === undefined) throw new Error('a gateway the reader reads is started with startNamedGateway')
    return port
  }))
}

/** The same, for ports a spec holds itself (a gateway that is a tunnel's stand-in, or one it decoys): the first port stands for the first declared name. */
export function gatewayEnvOf (ports: readonly number[]): Record<string, string> {
  const servers: Record<string, number> = {}
  GATEWAY_SERVERS.forEach((server, index) => { servers[server] = ports[index] ?? DEAD_PORT })
  for (const server of NAME_SERVICE_SERVERS) servers[server] = DEAD_PORT
  return gatewayIdentity().env(servers)
}

/**
 * The launch environment under which every name the reader may reach (each declared gateway and each name service) is `gateway`, so its request log holds whatever the reader asked
 * of any of them: a spec that says "nothing was asked of a public service yet" reads that log. `ipfsGatewayEnv` leaves the later gateways and the name services refused, so a request
 * to one of those never reaches a log.
 */
export function everyDeclaredNameEnv (gateway: Gateway): Record<string, string> {
  if (gateway.tlsPort === undefined) throw new Error('a gateway the reader reads is started with startNamedGateway')
  const port = gateway.tlsPort
  return gatewayIdentity().env(Object.fromEntries([...GATEWAY_SERVERS, ...NAME_SERVICE_SERVERS].map((server) => [server, port])))
}

/**
 * What a tunnel's fixture (a SOCKS5 fixture's `names`, a Nym fixture's `targets`) maps the declared names to, so a read the tunnel carries reaches `gateways` over HTTPS under the
 * real name: the first gateway answers for the first declared name, and so on. A name no gateway is given for is not mapped, so the tunnel refuses it.
 */
export function tunnelGatewayNames (...gateways: readonly Gateway[]): Record<string, { readonly host: string, readonly port: number }> {
  const names: Record<string, { readonly host: string, readonly port: number }> = {}
  gateways.forEach((gateway, index) => {
    const server = GATEWAY_SERVERS[index]
    if (server === undefined || gateway.tlsPort === undefined) throw new Error('a tunnel carries at most the declared gateways, each started with startNamedGateway')
    names[server] = { host: '127.0.0.1', port: gateway.tlsPort }
  })
  return names
}
