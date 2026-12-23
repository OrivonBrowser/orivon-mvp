// Transcribed from docs/architecture/capability-api.md's "orivon.bare" section and
// docs/architecture/handle-contracts.md's "BareWorker" section. Those documents are the specification.
//
// bare.ts - Starting a Pear desktop app's worker as a process (ADR-TBD-a-listed-publishers-app-may-run-its-bare-worker-as-a-process)
//
// PROVISIONAL, every member of this file. Only the Node shim calls it, and it is removed when no listed
// app needs a process beside the WebAssembly worker a site ships (the ADR's removal trigger). Held in its own file so manifest.ts and
// capability-api.ts stay under the source-size limit; `Orivon.bare` and `Capabilities.bare` point here.

import type { Handle } from './handles.js'

/**
 * `orivon.bare`: present on every page, usable only by an origin that holds `bare.worker` (provisional).
 * The grant is decided by the origin: a page published under a key on the allow-list holds it with no
 * question, and a page on a loopback address is asked every session under Orivon's highest warning. Any
 * other origin is refused. A tunnel or proxy route that applies to the app refuses every call.
 */
export interface OrivonBare {
  /** The pinned Bare runtime's versions, a plain value known when the page loads; null where no runtime is pinned. */
  readonly versions: Readonly<{ bare: string }> | null
  /**
   * Start `entry` (a path relative to the worker pack, one of the manifest's `bare.worker` `entries`) under
   * Orivon's pinned Bare runtime, as a process of this computer running as the person. `args` reach the worker
   * as `Bare.argv.slice(2)`. Refusals: 'denied' (no grant, or a gate of the ADR refused), 'unavailable'
   * (platform not supported, runtime missing or failing its pin, a tunnel or proxy route applies), 'invalid'
   * (entry not listed, pack refused, an argument that is not a string or holds a NUL). The OrivonError message
   * names the gate that refused.
   */
  run(entry: string, args?: readonly string[]): Promise<BareWorker>
  /** Real absolute paths the shim hands the app under this grant; refuses as `run` does. */
  paths(): Promise<BarePaths>
}

export interface BarePaths {
  /** The real folder that `orivon.fs`'s root `/` is on, for this origin: `<appDataRoot>/files`. */
  readonly root: string
  /** The platform's separator, for joining paths the worker receives. */
  readonly separator: '/' | '\\'
}

export interface BareExit {
  /** The exit code; null when a signal ended the process. */
  readonly code: number | null
  /** The signal that ended the process, as the platform names it; null when it exited on its own. */
  readonly signal: string | null
}

/**
 * A running worker. `readable`/`writable` carry the IPC connection (file descriptor 3, the worker's `Bare.IPC`),
 * raw bytes with no framing, half-closable as TcpSocket's are; the worker exits on its own when its end closes.
 * `closed` resolves once the process has exited and every stream has ended, however the process ended; it rejects
 * 'revoked' when the grant is withdrawn or the key leaves the list, and the process is then stopped. How the
 * process ended is `exit()`'s.
 *
 * Handle contracts, `BareWorker` section: close and half-close, the stop sequence, revocation.
 */
export interface BareWorker extends Handle {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  readonly stdin: WritableStream<Uint8Array>
  readonly stdout: ReadableStream<Uint8Array>
  readonly stderr: ReadableStream<Uint8Array>
  /** Send a signal to the process; resolves whether it was sent, false once the process has exited. Default `'SIGTERM'`. */
  kill(signal?: 'SIGTERM' | 'SIGKILL' | 'SIGINT' | 'SIGHUP'): Promise<boolean>
  /**
   * Resolves with how the process ended, once it has, whatever ended it (a stop Orivon made included). A method
   * that returns a promise and not a field: a handle that crosses into a Worker keeps only its `closed` promise.
   */
  exit(): Promise<BareExit>
}

/** What a manifest asks for under `capabilities.bare`: presence of `worker` is the declaration. */
export interface BareCapability {
  readonly worker?: BareWorkerCapability
}

/**
 * The worker pack an app ships and the entries of it that may be started (`CapabilityKind` `'bare.worker'`).
 * A grant carries no patterns: the origin, and for a loopback origin the answer to the question, decide it.
 */
export interface BareWorkerCapability {
  /** The bundle-relative folder holding `pack.json` and the files it lists, written as a relative path ending in `/`. */
  readonly pack: string
  /** Pack-relative paths `orivon.bare.run` may start: at least one, none absolute, none holding `..`. */
  readonly entries: readonly string[]
}
