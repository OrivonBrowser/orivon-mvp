// Test-only: lets an end-to-end spec put any question to the person in the window in front, which only a real
// caller can do otherwise, and read what was answered. Reachable only from Node code already running in this process
// (Playwright's ElectronApplication.evaluate()), never from a renderer-reachable surface, and absent from an ordinary
// build: same gate and reasoning as ../view-background-test-hook.ts.
import type { AskOptions, AskQuestion } from './ask-question.js'
import type { QuestionChange, QuestionResult, QuestionSpec } from './question-spec.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevQuestions {
  /** Asks `spec` of the tab in front of the focused window; its answer is appended to `results` when the person gives it. `change`, when given, is applied once the page reports the question drawn, as an asker changes an open question through `follow`. */
  readonly ask: (spec: QuestionSpec, change?: QuestionChange) => void
  readonly results: QuestionResult[]
  /** How many times the link of a question asked here was pressed. */
  readonly links: { pressed: number }
}

declare global {
  // Undefined except inside a process this hook was installed in.
  var __orivonDevAskQuestion: DevQuestions | undefined
}

export function installQuestionTestHook (ask: AskQuestion): void {
  if (!SEAM_ENABLED) return
  const results: QuestionResult[] = []
  const links = { pressed: 0 }
  globalThis.__orivonDevAskQuestion = {
    results,
    links,
    ask: (spec, change) => {
      let take: ((next: QuestionChange) => boolean) | undefined
      let applied = false
      const options: AskOptions = {
        ...(spec.link === undefined ? {} : { onLink: () => { links.pressed += 1 } }),
        ...(change === undefined
          ? {}
          : {
              follow: (taken) => { take = taken; return () => {} },
              onShown: () => { if (!applied) { applied = true; take?.(change) } }
            })
      }
      void ask({}, spec, options).then((result) => { results.push(result) }).catch((error: unknown) => { console.error('[question] the test hook\'s question failed:', error) })
    }
  }
}
