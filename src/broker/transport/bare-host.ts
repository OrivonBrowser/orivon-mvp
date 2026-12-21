// The broker's view of the worker host (`src/main/bare/worker-host.ts`, provisional): its three module functions as a
// `BareHost`, and each started process as a `BareProcessPort`. The one thing the host does not return is the moment it begins
// to stop a worker, which the broker must tell the page before the worker's IPC stream closes when the cause is a revocation:
// a Bare worker leaves the moment that stream closes, so a page told afterwards would see it end, not be revoked. The host
// calls `BareProcess.onStopping` listeners at the start of the stop, and this passes them on.

import { asWorkerPipe } from '../adapters/socket-streams.js'
import type { BareHost, BareProcessPort, BareStopReason } from '../bare-contracts.js'
import { bareWorkerPaths, startBareWorker, stopBareWorkers } from '../../main/bare/worker-host.js'
import type { BareProcess, StopReason } from '../../main/bare/worker-host.js'

/** What this module needs of the worker host: its three functions, replaceable in a test. */
export interface MainBareFunctions {
  readonly start: (...args: [...Parameters<typeof startBareWorker>, signal?: AbortSignal]) => ReturnType<typeof startBareWorker>
  readonly paths: typeof bareWorkerPaths
  readonly stop: (origin: string, reason: StopReason) => Promise<void>
}

/** `released` is the page letting go, which only the broker's own handle does, so it is never a cause the page is told. */
function stoppedByOrivon (reason: StopReason): reason is BareStopReason {
  return reason !== 'released'
}

function portOf (process: BareProcess): BareProcessPort {
  return {
    // The worker's own pipes: a process that exits with input unread ends them, it does not break them.
    ipc: asWorkerPipe(process.ipc),
    stdin: asWorkerPipe(process.stdin),
    stdout: asWorkerPipe(process.stdout),
    stderr: asWorkerPipe(process.stderr),
    exited: process.exited,
    kill: (signal) => process.kill(signal),
    stop: async () => { await process.stop() },
    onStopping (listener) {
      process.onStopping((reason) => { if (stoppedByOrivon(reason)) listener(reason) })
    }
  }
}

export function createMainBareHost (functions: MainBareFunctions = { start: startBareWorker, paths: bareWorkerPaths, stop: stopBareWorkers }): BareHost {
  return {
    start: async (origin, entry, args, caller, signal) => {
      const started = await functions.start(origin, entry, args, caller, ...(signal === undefined ? [] : [signal]))
      return 'gate' in started ? started : portOf(started)
    },
    paths: async (origin, caller) => await functions.paths(origin, caller),
    stop: async (origin, reason) => { await functions.stop(origin, reason) }
  }
}
