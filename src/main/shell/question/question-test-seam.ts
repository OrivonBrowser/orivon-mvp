// Test builds only: `__orivonDevAskQuestion(spec)` asks any question in the tab in front, so an end-to-end spec can draw
// a question level or kind that no flow raises on its own yet and read what the panel shows. Gated on the compiled-in
// flag the developer grant uses (../../dev/dev-grant.ts), so an ordinary build carries none of it:
// scripts/guards/dev-grant-absent.mjs looks for the global below in the output.
import type { QuestionResult, QuestionSpec } from './question-spec.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

declare global {
  // `var`: TypeScript requires it for a `declare global` augmentation.
  var __orivonDevAskQuestion: ((spec: QuestionSpec) => Promise<QuestionResult>) | undefined
}

/** Publishes (or, given undefined, withdraws) the test global; in an ordinary build SEAM_ENABLED is a literal `false` and this is dead code. */
export function exposeAskQuestion (ask: ((spec: QuestionSpec) => Promise<QuestionResult>) | undefined): void {
  if (SEAM_ENABLED) globalThis.__orivonDevAskQuestion = ask
}
