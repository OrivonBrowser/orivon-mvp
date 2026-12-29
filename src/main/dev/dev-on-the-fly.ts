// Test builds only: lets the integrations a site runs for itself be of a type and hosting this build does not run yet, so an
// end-to-end run can prove the rest of what happens to them. Compiled out of an ordinary build with the developer grant's flag
// (`scripts/guards/dev-grant-absent.mjs`); every other refusal a declaration meets runs as it does in production.
declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined

/** Whether the check that this build can run a declaration's hosting is left out for a site's own integration. */
export function onTheFlySkipsHostingCheck (): boolean {
  return typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true
}
