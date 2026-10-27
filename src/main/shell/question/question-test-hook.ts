// Test-only: lets an end-to-end spec put any question to the person in the window in front, which only a real
// caller can do otherwise, and read what was answered. Reachable only from Node code already running in this process
// (Playwright's ElectronApplication.evaluate()), never from a renderer-reachable surface, and absent from an ordinary
// build: same gate and reasoning as ../view-background-test-hook.ts.
import type { AskQuestion } from './ask-question.js'
import type { QuestionResult, QuestionSpec } from './question-spec.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevQuestions {
  /** Asks `spec` of the tab in front of the focused window; its answer is appended to `results` when the person gives it. */
  readonly ask: (spec: QuestionSpec) => void
  readonly results: QuestionResult[]
}

declare global {
  // Undefined except inside a process this hook was installed in.
  var __orivonDevAskQuestion: DevQuestions | undefined
}

export function installQuestionTestHook (ask: AskQuestion): void {
  if (!SEAM_ENABLED) return
  const results: QuestionResult[] = []
  globalThis.__orivonDevAskQuestion = {
    results,
    ask: (spec) => { void ask({}, spec).then((result) => { results.push(result) }).catch((error: unknown) => { console.error('[question] the test hook\'s question failed:', error) }) }
  }
}
