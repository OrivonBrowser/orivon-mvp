// Lets an end-to-end spec call the check before publishing for a page's principal and read what the scans did, from Node code already in the
// process (Playwright's `evaluate()`): the check is otherwise reached only through an announce, so a spec that tests the check alone has no other way to it. Never wired to a
// page, an IPC channel or a preload, and compiled out of an ordinary build: the same flag and reasoning as ./dev-grant.ts.
// scripts/guards/dev-grant-absent.mjs looks for `__orivonDevPublishGate`.
import type { PublishGate } from '../publish-scan/gate.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

declare global {
  var __orivonDevPublishGate: PublishGate | undefined
}

/** Puts the gate on `globalThis` in a build that carries the seam. */
export function exposePublishGateForTests (gate: PublishGate): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevPublishGate = gate
}
