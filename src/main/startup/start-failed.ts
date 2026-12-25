// What a start that threw does. A browser with no window would sit unseen, holding the profile's lock so that every later
// start hands over to it and exits, so it says why and ends; with a window on screen the person keeps it.

export interface StartFailureSteps {
  readonly hasWindow: () => boolean
  /** The crash record the next start offers a report for. */
  readonly record: (error: unknown) => void
  readonly showError: (title: string, message: string) => void
  readonly end: () => void
}

export function startFailed (error: unknown, steps: StartFailureSteps): void {
  console.error('[main] starting up failed:', error)
  try { steps.record(error) } catch (caught) { console.error('[main] recording the failed start failed:', caught) }
  if (steps.hasWindow()) return
  try {
    steps.showError('Orivon failed to start', error instanceof Error ? error.message : String(error))
  } finally {
    steps.end()
  }
}
