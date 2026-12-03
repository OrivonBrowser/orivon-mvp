// Test builds only: whether an integration may reach this machine, named by ORIVON_TEST_INTEGRATION_LOOPBACK=1, so a suite can
// serve a node from a loopback fixture. It widens loopback and never the local network. Gated on the same compiled-in flag as
// the developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it, which scripts/guards/dev-grant-absent.mjs
// proves by looking for the variable's name in the output.

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export function integrationLoopbackAllowed (env: Readonly<Record<string, string | undefined>>): boolean {
  return SEAM_ENABLED ? env['ORIVON_TEST_INTEGRATION_LOOPBACK'] === '1' : false
}
