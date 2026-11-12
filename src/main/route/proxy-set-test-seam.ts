// Test builds only: how long a change of a session's proxy is held back before it is sent, so a suite can make a request in
// a session that has no setting yet. Gated on the same compiled-in flag as ../dev/dev-grant.ts, so an ordinary build carries
// none of it (scripts/check-dev-grant-absent.mjs looks for __orivonDevProxySetDelayMs in the output).

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

declare global {
  var __orivonDevProxySetDelayMs: number | undefined
}

/** A wait for the delay a suite set, read at the moment a change begins; nothing to wait for in an ordinary build, so a change takes no extra turn there. */
export function proxySetDelay (): Promise<void> | undefined {
  if (!SEAM_ENABLED) return undefined
  const ms = globalThis.__orivonDevProxySetDelayMs
  return typeof ms === 'number' && ms > 0 ? new Promise<void>((resolve) => { setTimeout(resolve, ms) }) : undefined
}
