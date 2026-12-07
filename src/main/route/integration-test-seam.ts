// Test builds only: which loopback port stands in for a server a held `https.connect` or `tcp.connect` pattern names (ORIVON_TEST_INTEGRATION_SERVERS), so a suite
// can answer for a real server, or for a node on this computer's own port, from a fixture. It is read by the one connect path after the name's own pattern check and never widens it: a name no pattern
// names is refused before it is asked, and loopback is reached only by a pattern that names it, as for every caller. Gated on the same compiled-in flag as
// the developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it, which scripts/guards/dev-grant-absent.mjs proves by looking for the
// variable's name in the output.
declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

type Env = Readonly<Record<string, string | undefined>>

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
/** A lower-case name of two or more labels, the last not all digits (so no address), or `localhost` (a node on this computer), a colon and a port without a leading zero. */
const SERVER = new RegExp(`^(?:(?:${LABEL}\\.)+(?!\\d+:)${LABEL}|localhost):[1-9][0-9]{0,4}$`)

/**
 * The loopback port that stands in for each server, from `ORIVON_TEST_INTEGRATION_SERVERS`: a JSON object `{"<host>:<port>": <loopback port>}`.
 * A server is named as its pattern names it, so a fixture answers for the real name (`api.example.org:443`) on a port it can bind without privilege.
 * Absent in an ordinary build and when the variable is unset or empty. A value that is not that object throws, so a suite that mistyped it fails at
 * launch and never runs against the real server.
 */
export function integrationTestServers (env: Env): ReadonlyMap<string, number> | undefined {
  if (!SEAM_ENABLED) return undefined
  const raw = env['ORIVON_TEST_INTEGRATION_SERVERS']
  if (raw === undefined || raw === '') return undefined
  const fail = (): never => { throw new Error('ORIVON_TEST_INTEGRATION_SERVERS must be a JSON object of "<host>:<port>": <loopback port>') }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return fail() }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail()
  const map = new Map<string, number>()
  for (const [server, port] of Object.entries(parsed)) {
    if (server.length > 120 || !SERVER.test(server) || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return fail()
    map.set(server, port)
  }
  return map
}
