// What the launch environment of a spec says when its own servers stand beside the fixture gateway: one map and one file of trusted certificates, so both must be in it.
import { readFileSync } from 'node:fs'
import { afterAll, expect, it } from 'vitest'
import { GATEWAY_SERVERS, gatewayEnvOf } from './ipfs-gateway-names.js'
import { serverIdentity } from './integration-servers.js'

const own = serverIdentity(['own.example'])
afterAll(() => { own.close() })

const servers = (env: Record<string, string>): Record<string, number> => JSON.parse(env['ORIVON_TEST_INTEGRATION_SERVERS'] ?? '{}') as Record<string, number>

it('trusts and maps only its own servers when nothing stands beside them', () => {
  const env = own.env({ 'own.example:443': 41_001 })
  expect(servers(env)).toEqual({ 'own.example:443': 41_001 })
  expect(readFileSync(env['NODE_EXTRA_CA_CERTS'] ?? '', 'utf8')).toBe(own.cert)
})

it('keeps the servers of the environment beside it, and trusts the certificates of both', () => {
  const beside = gatewayEnvOf([41_002])
  const env = own.env({ 'own.example:443': 41_001 }, beside)
  expect(servers(env)).toEqual({ ...servers(beside), 'own.example:443': 41_001 })
  expect(servers(env)[GATEWAY_SERVERS[0] ?? '']).toBe(41_002)
  const trusted = readFileSync(env['NODE_EXTRA_CA_CERTS'] ?? '', 'utf8')
  expect(trusted).toContain(own.cert)
  expect(trusted).toContain(readFileSync(beside['NODE_EXTRA_CA_CERTS'] ?? '', 'utf8'))
})

it('names the server of its own when both environments map one', () => {
  const env = own.env({ [GATEWAY_SERVERS[0] ?? '']: 41_003 }, gatewayEnvOf([41_002]))
  expect(servers(env)[GATEWAY_SERVERS[0] ?? '']).toBe(41_003)
})

it('trusts only its own certificate when the environment beside it trusts none', () => {
  const env = own.env({ 'own.example:443': 41_001 }, { ORIVON_TEST_INTEGRATION_SERVERS: JSON.stringify({ 'other.example:443': 41_004 }) })
  expect(servers(env)).toEqual({ 'other.example:443': 41_004, 'own.example:443': 41_001 })
  expect(readFileSync(env['NODE_EXTRA_CA_CERTS'] ?? '', 'utf8')).toBe(own.cert)
})
