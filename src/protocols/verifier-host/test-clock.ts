// Test builds only: sets this process's clock off, as a computer with a wrong
// system clock would have it, so a suite can prove the light client allows for
// it. Gated on the same compiled-in flag as the developer grant, so an ordinary
// build carries none of it.

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** Call before anything wraps `Date.now`. */
export function applyTestClockOffset (): void {
  if (!SEAM_ENABLED) return
  const offset = Number(process.env['ORIVON_TEST_CLOCK_OFFSET_MS'])
  if (!Number.isFinite(offset) || offset === 0) return
  const real = Date.now
  Date.now = () => real.call(Date) + offset
}
