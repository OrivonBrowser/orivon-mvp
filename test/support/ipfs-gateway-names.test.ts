// What the launch environment of a spec says about the IPFS reader's gateways: each declared name goes to the fixture given for it in the order the reader asks them, and every
// name no fixture stands for is a refused connection, so a run can never reach a live gateway.
import { expect, it } from 'vitest'
import { DEAD_PORT, GATEWAY_HOSTS, GATEWAY_SERVERS, NAME_SERVICE_SERVERS, gatewayEnvOf, ipfsGatewayEnv, tunnelGatewayNames } from './ipfs-gateway-names.js'

const servers = (env: Record<string, string>): Record<string, number> => JSON.parse(env['ORIVON_TEST_INTEGRATION_SERVERS'] ?? '{}') as Record<string, number>
/** A stand-in for a started fixture: only the port the HTTPS listener holds matters to the mapping. */
const fixture = (tlsPort: number | undefined): Parameters<typeof ipfsGatewayEnv>[0] => ({ tlsPort } as unknown as Parameters<typeof ipfsGatewayEnv>[0])

it('maps the first port to the first declared gateway, and every name no port is given for to a port nothing listens on', () => {
  const map = servers(gatewayEnvOf([41_001, 41_002]))
  expect(map[GATEWAY_SERVERS[0] ?? '']).toBe(41_001)
  expect(map[GATEWAY_SERVERS[1] ?? '']).toBe(41_002)
  for (const server of GATEWAY_SERVERS.slice(2)) expect(map[server], server).toBe(DEAD_PORT)
  for (const server of NAME_SERVICE_SERVERS) expect(map[server], server).toBe(DEAD_PORT)
  expect(Object.keys(map).sort()).toEqual([...GATEWAY_SERVERS, ...NAME_SERVICE_SERVERS].sort())
})

it('trusts the certificate the fixtures serve under, and maps no name the declaration does not list', () => {
  const env = gatewayEnvOf([])
  expect(env['NODE_EXTRA_CA_CERTS']).toMatch(/ca\.pem$/)
  for (const server of Object.keys(servers(env))) expect(server).toMatch(/:443$/)
  expect(Object.values(servers(env)).every((port) => port === DEAD_PORT)).toBe(true)
})

it('takes the fixtures in the order the reader asks the gateways, and refuses one that has no HTTPS listener', () => {
  expect(servers(ipfsGatewayEnv(fixture(42_001), fixture(42_002)))[GATEWAY_SERVERS[1] ?? '']).toBe(42_002)
  expect(() => ipfsGatewayEnv(fixture(undefined))).toThrow('startNamedGateway')
  expect(() => ipfsGatewayEnv('http://127.0.0.1:1')).toThrow('startNamedGateway')
})

it('maps a tunnel\'s names to the fixtures in the same order, and no more names than the declaration lists', () => {
  const names = tunnelGatewayNames(fixture(43_001), fixture(43_002))
  expect(names).toEqual({ [GATEWAY_SERVERS[0] ?? '']: { host: '127.0.0.1', port: 43_001 }, [GATEWAY_SERVERS[1] ?? '']: { host: '127.0.0.1', port: 43_002 } })
  expect(GATEWAY_HOSTS.length).toBe(GATEWAY_SERVERS.length)
  expect(() => tunnelGatewayNames(...GATEWAY_SERVERS.map(() => fixture(1)), fixture(1))).toThrow('declared gateways')
})
