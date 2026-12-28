// Test builds only: whether a front may dial a loopback address that the name chain answered, named by
// ORIVON_TEST_NAME_FRONT_LOOPBACK=1, so a suite can serve a fixture site from this computer, and the port such an address is dialled on,
// named by ORIVON_TEST_NAME_FRONT_LOOPBACK_PORT, because a suite cannot listen on 443 or 80. It widens loopback and never the local
// network. Gated on the same compiled-in flag as the developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it,
// which scripts/guards/dev-grant-absent.mjs proves by looking for the variable's name in the output.

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export function frontLoopbackAllowed (env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return SEAM_ENABLED ? env['ORIVON_TEST_NAME_FRONT_LOOPBACK'] === '1' : false
}

/** The port a loopback address the chain answered is dialled on instead of the one the name was asked on, or undefined for none: the seam is on and names a valid one. */
export function frontLoopbackPort (env: Readonly<Record<string, string | undefined>> = process.env): number | undefined {
  if (!frontLoopbackAllowed(env)) return undefined
  const named = env['ORIVON_TEST_NAME_FRONT_LOOPBACK_PORT']
  if (named === undefined || !/^\d{1,5}$/.test(named)) return undefined
  const port = Number(named)
  return port >= 1 && port <= 65_535 ? port : undefined
}
