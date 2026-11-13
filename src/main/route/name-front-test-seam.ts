// Test builds only: whether a front may dial a loopback address that the name chain answered, named by
// ORIVON_TEST_NAME_FRONT_LOOPBACK=1, so a suite can serve a fixture site from this computer. It widens loopback and never the local
// network. Gated on the same compiled-in flag as the developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it,
// which scripts/check-dev-grant-absent.mjs proves by looking for the variable's name in the output.

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export function frontLoopbackAllowed (env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return SEAM_ENABLED ? env['ORIVON_TEST_NAME_FRONT_LOOPBACK'] === '1' : false
}
