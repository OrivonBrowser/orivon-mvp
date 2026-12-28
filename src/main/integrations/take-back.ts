// Undoing an install that was refused or cut short.
import { noteProblem } from '../diagnostics/problem-hook.js'

/**
 * Takes back what an install put in place, newest first, each step tried whatever the one before did. A step that cannot be taken back is said in the log and noted where the person reads problems:
 * what it set up may remain, and the grants of an integration that no row lists are taken back at the next start. A private window adds nothing, so none of its lines reaches here.
 */
export async function takeBack (undo: readonly (() => void | Promise<void>)[]): Promise<void> {
  for (const step of [...undo].reverse()) {
    try {
      await step()
    } catch (error) {
      console.warn(`[integrations] a step of an install could not be taken back: ${String(error)}`)
      noteProblem({ area: 'integration', summary: 'A step of an install that was refused or cut short could not be taken back, so something it set up may remain.', code: 'install-take-back-failed' })
    }
  }
}
