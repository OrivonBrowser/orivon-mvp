// How the process ends at an error nothing caught. Electron's `app.exit` ends the process on the spot and skips `before-quit`, the one place the integration hosts' views are closed and
// kept from being opened again: a view still alive, or one the host supervisor is opening, then ends the process with a segmentation fault instead of its exit code. So what the browser
// stops first (`recordFatal` in main/index.ts) is waited for, for as long as `STOP_WAIT_MS` at most: an error that cannot wait still ends the process.

export interface FatalExitDeps {
  /** Ends the process with the failure code. */
  readonly exit: () => void
  /** Runs `run` once `ms` have passed. */
  readonly later: (run: () => void, ms: number) => void
}

/** The longest the exit waits for what is stopped before it. */
export const STOP_WAIT_MS = 2000

/** The function that ends the process: the first call exits once `stopping` is settled or `STOP_WAIT_MS` is up, at once when there is nothing to wait for; later calls change nothing. */
export function createFatalExit (deps: FatalExitDeps): (stopping?: Promise<unknown> | void) => void {
  let started = false
  return (stopping) => {
    if (started) return
    started = true
    let ended = false
    const end = (): void => {
      if (ended) return
      ended = true
      deps.exit()
    }
    if (stopping === undefined) {
      end()
      return
    }
    void stopping.then(end, end)
    deps.later(end, STOP_WAIT_MS)
  }
}
