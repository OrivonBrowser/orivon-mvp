// Test builds only: how long a change of a session's proxy is held back before it is sent, and how long the bridge's priming of a session is held
// back after its change ended, so a suite can make a request in a session that has no setting yet, or has one that is not primed yet. Gated on the
// same compiled-in flag as ../dev/dev-grant.ts, so an ordinary build carries none of it (scripts/guards/dev-grant-absent.mjs looks for
// __orivonDevProxySetDelayMs and __orivonDevBridgePrimingDelayMs in the output).

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

declare global {
  var __orivonDevProxySetDelayMs: number | undefined
  var __orivonDevBridgePrimingDelayMs: number | undefined
}

function waitFor (ms: number | undefined): Promise<void> | undefined {
  return typeof ms === 'number' && ms > 0 ? new Promise<void>((resolve) => { setTimeout(resolve, ms) }) : undefined
}

/** A wait for the delay a suite set, read at the moment a change begins; nothing to wait for in an ordinary build, so a change takes no extra turn there. */
export function proxySetDelay (): Promise<void> | undefined {
  return SEAM_ENABLED ? waitFor(globalThis.__orivonDevProxySetDelayMs) : undefined
}

/** The delay a suite set for the priming of a session, read when its change begins and started when the change ended, so a request made once the setting is applied meets a session that is not primed yet; nothing in an ordinary build. */
export function bridgePrimingDelay (): (() => Promise<void> | undefined) | undefined {
  if (!SEAM_ENABLED) return undefined
  const ms = globalThis.__orivonDevBridgePrimingDelayMs
  return typeof ms === 'number' && ms > 0 ? () => waitFor(ms) : undefined
}
