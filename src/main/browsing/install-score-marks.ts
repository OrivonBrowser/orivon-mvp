// Starts asking the Web3 Score providers that are on for their marks, and keeps the set in step with the providers the
// person has on (./provider-marks-lists.ts). The first ask waits so it never competes with the first window.
import { scoreMarksStartDelayMs } from '../verifier/test-seam.js'
import type { ShellInstaller } from '../shell/shell-installers.js'

export const installScoreMarks: ShellInstaller = {
  name: 'score-marks',
  install: (_app, services, ctx) => {
    const marks = services.scoreMarks
    ctx.integrations?.onChange(() => { marks.changed() })
    const delay = scoreMarksStartDelayMs()
    if (delay !== undefined) setTimeout(() => { marks.start() }, delay).unref()
  }
}
