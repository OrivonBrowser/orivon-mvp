// The broker's view of the worker host (`src/main/bare/worker-host.ts`, provisional): its three module functions as a
// `BareHost`, and each started process as a `BareProcessPort`. The one thing the host does not push is the moment it begins
// to stop a worker, which the broker must tell the page at once when the cause is a revocation; the host records the reason
// as soon as the stop begins (`BareProcess.stopReason`), and this watches it, at `STOP_WATCH_MS`, until the process is gone.

import type { BareHost, BareProcessPort, BareStopReason } from '../bare-contracts.js'
import { bareWorkerPaths, startBareWorker, stopBareWorkers } from '../../main/bare/worker-host.js'
import type { BareProcess, StopReason } from '../../main/bare/worker-host.js'

/** How often a running worker's stop reason is read. A revocation reaches the page's streams within this, while the process still has its grace time. */
export const STOP_WATCH_MS = 50

/** What this module needs of the worker host: its three functions, replaceable in a test. */
export interface MainBareFunctions {
  readonly start: typeof startBareWorker
  readonly paths: typeof bareWorkerPaths
  readonly stop: (origin: string, reason: StopReason) => Promise<void>
}

/** `released` is the page letting go, which only the broker's own handle does, so it is never a cause the page is told. */
function stoppedByOrivon (reason: StopReason | undefined): reason is BareStopReason {
  return reason !== undefined && reason !== 'released'
}

function portOf (process: BareProcess, watchMs: number): BareProcessPort {
  const listeners: Array<(reason: BareStopReason) => void> = []
  let told: BareStopReason | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  function look (): void {
    const reason = process.stopReason()
    if (!stoppedByOrivon(reason) || told !== undefined) return
    told = reason
    clearInterval(timer)
    for (const listener of listeners) listener(reason)
  }

  process.exited.then(
    () => { clearInterval(timer) },
    () => { clearInterval(timer) }
  ).catch((error: unknown) => { console.error('[broker] ending the watch of a worker failed:', error) })
  return {
    ipc: process.ipc,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    exited: process.exited,
    kill: (signal) => process.kill(signal),
    stop: async () => { await process.stop() },
    onStopping (listener) {
      listeners.push(listener)
      if (told !== undefined) { listener(told); return }
      look()
      if (told === undefined && timer === undefined) {
        timer = setInterval(look, watchMs)
        timer.unref()
      }
    }
  }
}

export function createMainBareHost (functions: MainBareFunctions = { start: startBareWorker, paths: bareWorkerPaths, stop: stopBareWorkers }, watchMs: number = STOP_WATCH_MS): BareHost {
  return {
    start: async (origin, entry, args, caller) => {
      const started = await functions.start(origin, entry, args, caller)
      return 'gate' in started ? started : portOf(started, watchMs)
    },
    paths: async (origin, caller) => await functions.paths(origin, caller),
    stop: async (origin, reason) => { await functions.stop(origin, reason) }
  }
}
