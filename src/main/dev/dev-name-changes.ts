// Lets an end-to-end spec read how the browser's reading of the declared name calls ended, as `orivon://report` reads it, from Node code already in the process
// (Playwright's `evaluate()`). Never wired to a page, an IPC channel or a preload, and compiled out of an ordinary build: the same flag and
// reasoning as ./dev-grant.ts. scripts/guards/dev-grant-absent.mjs looks for `__orivonDevNameChanges`.
import { nameChangeReading, nameJudgementReading } from '../diagnostics/name-change-hook.js'
import type { NameChanges, NameJudgements } from '../diagnostics/name-change-hook.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevNameChanges {
  /** What the report states of how the calls were read, now. */
  readonly reading: () => NameChanges
  /** What the report states the reading of the calls found. */
  readonly judgements: () => NameJudgements
}

declare global {
  var __orivonDevNameChanges: DevNameChanges | undefined
}

/** Puts the report's reading of the name calls on `globalThis` in a build that carries the seam. */
export function exposeNameChangesForTests (): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevNameChanges = { reading: nameChangeReading, judgements: nameJudgementReading }
}
