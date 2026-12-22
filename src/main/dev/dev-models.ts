// Lets an end-to-end spec read the record of the model calls the browser keeps (those through the person's Claude Code) back, from Node code already in the process (Playwright's `evaluate()`). Never wired
// to a page, an IPC channel or a preload, and compiled out of an ordinary build: the same flag and reasoning as ./dev-grant.ts. scripts/guards/dev-grant-absent.mjs looks for `__orivonDevModels`.
import type { LedgerEntry } from '../standards/model-providers/call-ledger.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevModelsHook {
  /** The call record as kept now, oldest first. */
  calls: () => readonly LedgerEntry[]
}

declare global {
  var __orivonDevModels: DevModelsHook | undefined
}

/** Puts the hook on `globalThis` in a build that carries the seam. */
export function exposeModelsForTests (calls: () => readonly LedgerEntry[]): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevModels = { calls }
}
