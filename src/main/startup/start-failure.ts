// What the dialog of a start that failed says. The process exits after it, so the dialog cannot open the report form:
// the next start's bar (restore-overlay.ts) offers it, and the dialog says so only when that bar will be there.

/** What decides whether the next start offers a report: a private session and a kiosk never show the bar, and without diagnostics the failure leaves no record to report. */
export interface StartFailureContext {
  readonly isPrivate: boolean
  readonly kiosk: boolean
  readonly diagnosticsRunning: boolean
}

export const REPORT_OFFERED_LINE = 'If Orivon starts again, its first window offers to send a report about this.'

export function startFailureText (message: string, context: StartFailureContext): string {
  const offered = !context.isPrivate && !context.kiosk && context.diagnosticsRunning
  return offered ? `${message}\n\n${REPORT_OFFERED_LINE}` : message
}
