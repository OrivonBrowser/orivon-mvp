// What the broker needs of the worker host and of a running worker, for `orivon.bare` (provisional). The host lives in
// `src/main/bare/`, which the broker never imports: it is handed in as `CreateBrokerOptions.bareHost`, read live on each
// call, because the shell builds it after the broker is wired. Pure declarations, no behaviour.

import type { Duplex, Readable, Writable } from 'node:stream'
import type { BareExit, BarePaths, Handle, OrivonErrorCode } from '../contracts/index.js'
import type { CloseReason } from './handles/handle-contracts.js'

/** Why Orivon began to stop a worker that nobody on the page asked to stop. `'revoked'` and `'unlisted'` are the two a page is told as a revocation. */
export type BareStopReason = 'revoked' | 'unlisted' | 'route' | 'last-page' | 'quit'

/** A refusal at one of the host's gates; `gate` names it and `message` says why. */
export interface BareRefusal {
  readonly code: 'denied' | 'unavailable' | 'invalid'
  readonly gate: string
  readonly message: string
}

/** The dialog parent of the calling tab: the same shape `app.requestGrant` hands its question (`RequestGrantCaller`). */
export interface BareCaller {
  readonly window: () => unknown
  readonly stillOn: (origin: string) => boolean
  readonly id?: unknown
  readonly contents?: () => unknown
}

/** One running worker, as the host hands it over. `ipc` is file descriptor 3. */
export interface BareProcessPort {
  readonly ipc: Duplex
  readonly stdin: Writable
  readonly stdout: Readable
  readonly stderr: Readable
  readonly exited: Promise<BareExit>
  /** Sends `signal` to the process itself; false once it is gone. */
  kill (signal?: NodeJS.Signals): boolean
  /** The stop sequence for this one worker: close the IPC stream, wait `LIMITS.bareStopGraceMs`, kill the process tree. Settles once the process is gone. */
  stop (): Promise<void>
  /**
   * Calls `listener` with the reason as soon as the host begins to stop this worker for any cause but the page's own
   * `close()`, and at once when a stop has already begun. The broker turns `'revoked'` and `'unlisted'` into a revocation.
   */
  onStopping (listener: (reason: BareStopReason) => void): void
}

/** The three functions of the worker host the broker calls. */
export interface BareHost {
  /** `abandoned` aborts when the page no longer waits for the answer: a start that has not happened yet need not. */
  start (origin: string, entry: string, args: readonly string[], caller: BareCaller | undefined, abandoned?: AbortSignal): Promise<BareProcessPort | BareRefusal>
  paths (origin: string, caller: BareCaller | undefined): Promise<BarePaths | BareRefusal>
  stop (origin: string, reason: BareStopReason): Promise<void>
}

/**
 * A `BareWorker` as the broker's transport sees it: the five byte streams over the worker's pipes, and the escape hatches
 * every broker handle carries (`fail`, `onUnlink`: `./handles/handle-contracts.ts`). Not part of `contracts/`.
 */
export interface FailableBareWorker extends Handle {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  readonly stdin: WritableStream<Uint8Array>
  readonly stdout: ReadableStream<Uint8Array>
  readonly stderr: ReadableStream<Uint8Array>
  /** Resolves with how the process ended, and never rejects. */
  readonly exited: Promise<BareExit>
  kill (signal?: 'SIGTERM' | 'SIGKILL' | 'SIGINT' | 'SIGHUP'): Promise<boolean>
  /** The app discarding the IPC connection (`writable.abort()`): the process is stopped as `close()` stops it. */
  abort (): void
  fail (code: OrivonErrorCode, platformCode?: string): void
  onUnlink (listener: (reason: CloseReason, code?: OrivonErrorCode) => void): void
}

/** `Broker['bare']`: the grant is the host's to check (its consent gate), so nothing here reads one except to file the handle under it. */
export interface BrokerBareMethods {
  /** Starts `entry`, refusing with the gate's code and message, and answers the worker handle. */
  run (origin: string, entry: string, args: readonly string[], caller: BareCaller | undefined, abandoned?: AbortSignal): Promise<FailableBareWorker>
  paths (origin: string, caller: BareCaller | undefined): Promise<BarePaths>
  /** What `orivon://report` says of the handles: how many worker handles are open, and how many of those belong to a process that has already exited (the page has not drained its streams, so `closed` is still pending). */
  counts (): BareHandleCounts
}

export interface BareHandleCounts {
  readonly held: number
  readonly exitedAwaitingPage: number
}
