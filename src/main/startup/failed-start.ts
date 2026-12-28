// What the boot does when part of a start failed: says which subsystem did, and ends the process when a critical one failed or the start threw with no window on screen.
import { app, BaseWindow, dialog } from 'electron'
import { diagnostics as runningDiagnostics } from '../diagnostics/diagnostics-runner.js'
import { failureDetail, noteProblem } from '../diagnostics/problem-hook.js'
import { criticalFailureMessage, type SubsystemFailure } from '../registry.js'
import { KIOSK_FLAG } from '../window-state/kiosk.js'
import { createFatalExit } from './fatal-exit.js'
import { endStartAtCritical, recordFailedStart, stopAfterFailedStart } from './record-fatal.js'
import { startFailed } from './start-failed.js'
import { startFailureText } from './start-failure.js'

export function reportSubsystemFailures (failures: readonly SubsystemFailure[]): void {
  // Loud, never silent. A subsystem that failed to start may be a capability that is now enforcing nothing, and
  // handle-contracts.md's "What the shim must do" section (rule 2) makes it binding that error visibility in
  // security-relevant code is HIGHER than the default, not lower.
  for (const { name, phase, error } of failures) {
    console.error(`[orivon] subsystem "${name}" failed during ${phase}:`, error)
    // Noted as well, so a report from this run can be about it; one that fails before diagnostics starts is in the log only.
    const detail = failureDetail(error)
    noteProblem({ area: 'startup', summary: `Part of Orivon did not start: ${name}`, code: phase, ...(detail === undefined ? {} : { detail }) })
  }
}

const endProcess = createFatalExit({ exit: () => { app.exit(1) }, later: (run, ms) => { setTimeout(run, ms) } })

function showStartFailure (title: string, message: string, isPrivate: boolean): void {
  dialog.showErrorBox(title, startFailureText(message, { isPrivate, kiosk: app.commandLine.hasSwitch(KIOSK_FLAG.slice(2)), diagnosticsRunning: runningDiagnostics() !== undefined }))
}

// A CRITICAL subsystem failing (today: the broker and the route) means the
// capability layer or the routing is dark -- a browser that only looks like it
// works is strictly worse than none: every orivon.* call from every app would be
// silently unroutable, with only a main-process console line as evidence. Fail
// loud instead (open-questions.md A51). True when it ended the start; checked
// after `afterReady` and again when the tail has ended, where the gate on web
// pages then never opens (startup/window-first.ts).
export function stopOnCritical (failures: readonly SubsystemFailure[], isPrivate: boolean): boolean {
  const fatal = criticalFailureMessage([...failures])
  if (fatal === null) return false
  // The record the next start's bar offers a report for, and the integration hosts stopped: app.exit skips the orderly quit that would clear the run marker and close them.
  endStartAtCritical(fatal, {
    show: () => { showStartFailure('Orivon failed to start', fatal, isPrivate) },
    end: endProcess
  })
  return true
}

/** The start threw: `start-failed.ts` decides whether the process ends. */
export function endFailedStart (error: unknown, isPrivate: boolean): void {
  startFailed(error, {
    hasWindow: () => BaseWindow.getAllWindows().length > 0,
    record: recordFailedStart,
    showError: (title, message) => { showStartFailure(title, message, isPrivate) },
    end: () => { endProcess(stopAfterFailedStart()) }
  })
}
