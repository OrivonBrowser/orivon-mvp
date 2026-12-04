// Test builds only: whether an integration may reach this machine, named by ORIVON_TEST_INTEGRATION_LOOPBACK=1, so a suite can
// serve a node from a loopback fixture, and which loopback port stands in for a server an integration declares in `net`
// (ORIVON_TEST_INTEGRATION_SERVERS). It widens loopback and never the local network. Gated on the same compiled-in flag as
// the developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it, which scripts/guards/dev-grant-absent.mjs
// proves by looking for the variables' names in the output.
import { parseNetServer } from '../../standards/net-need.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

type Env = Readonly<Record<string, string | undefined>>

export function integrationLoopbackAllowed (env: Env): boolean {
  return SEAM_ENABLED ? env['ORIVON_TEST_INTEGRATION_LOOPBACK'] === '1' : false
}

/**
 * The loopback port that stands in for each declared server, from `ORIVON_TEST_INTEGRATION_SERVERS`: a JSON object `{"<host>:<port>": <loopback port>}`.
 * A server is named as a declaration names it, so a fixture answers for the real name (`api.example.org:443`) on a port it can bind without privilege.
 * Read only together with `ORIVON_TEST_INTEGRATION_LOOPBACK=1`, since a stand-in is a loopback address; absent otherwise. A value that is not that object
 * throws, so a suite that mistyped it fails at launch and never runs against the real server.
 */
export function integrationTestServers (env: Env): ReadonlyMap<string, number> | undefined {
  if (!SEAM_ENABLED || env['ORIVON_TEST_INTEGRATION_LOOPBACK'] !== '1') return undefined
  const raw = env['ORIVON_TEST_INTEGRATION_SERVERS']
  if (raw === undefined || raw === '') return undefined
  const fail = (): never => { throw new Error('ORIVON_TEST_INTEGRATION_SERVERS must be a JSON object of "<host>:<port>": <loopback port>') }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return fail() }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail()
  const map = new Map<string, number>()
  for (const [server, port] of Object.entries(parsed)) {
    if (parseNetServer(server) === undefined || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return fail()
    map.set(server, port)
  }
  return map
}
