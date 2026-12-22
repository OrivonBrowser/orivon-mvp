// The host's way to a source that runs as a page, which only main can reach: a call is a message with an id, and the answer is main's
// `gather-reply`. A reply that never comes is the failure to expect, so every call has a deadline here as well as in main, and a caller
// that gives up tells main to stop (`gather-cancel`).

import type { StepReport } from '../resolution/progress.js'
import { GATHER_FAILURES, MAX_GATHER_MS } from './protocol.js'
import type { FromHost, GatherCall, GatherFailure, ToHost, TunnelRoute } from './protocol.js'

/** How long past its own deadline a call waits for main's answer before it counts as lost. */
const REPLY_GRACE_MS = 2_000
/** The most often a source's line counts as the call working. */
const MOVED_EVERY_MS = 1_000

/** Main's answer to a call was a failure, or none came in time. */
export class GatherCallFailed extends Error {
  constructor (readonly code: GatherFailure, message: string) {
    super(message)
  }
}

export interface GatherAsk {
  /** The row of the source to ask. */
  readonly row: string
  readonly call: GatherCall
  /** Whom the call serves: "load of bisq.eth". */
  readonly onBehalfOf: string
  /** The opaque key of the profile space the load is made for, with every call, so main can hold a mount to the space it was made in. */
  readonly partition: string
  /** The partition the key was made from, when it is a website's origin, on a `mount`: main stamps it with the generation of the site (`gather-call`'s `origin`). */
  readonly origin?: string
  /** The load has no profile space, so `partition` is a key made for it alone (`gather-call`'s `unspaced`). On a `mount`. */
  readonly unspaced?: true
  /** The tunnel the load's profile uses, on every call of the load; absent for the direct route. */
  readonly route?: TunnelRoute
  readonly deadlineMs: number
  /**
   * Set on a call whose source may take longer while it says it is working: `deadlineMs` is then how long it may go without a line, and this the most
   * the call takes, never past `MAX_GATHER_MS`. It counts only with `report`, without which main is not asked for the lines.
   */
  readonly longestMs?: number
  /** Told of each line that counted, on a call with `longestMs`. */
  readonly moved?: () => void
  /** The step the load lists for this call: the source's lines of what it is doing are shown on it. Absent for a call nobody watches, and then main is not asked for the lines. */
  readonly report?: StepReport
}

export interface GatherAsker {
  /** Resolves with the value main answered. Rejects with `GatherCallFailed`, or with the signal's reason when the caller gave up. */
  ask: (ask: GatherAsk, signal?: AbortSignal) => Promise<unknown>
  /** Main's answer to a call. One for a call that is not open is dropped. */
  reply: (message: Extract<ToHost, { type: 'gather-reply' }>) => void
  /** A line the source says of what it is doing for an open call, handed to that call's report; one for a call that is not open, or has no report, is dropped. */
  progress: (message: Extract<ToHost, { type: 'call-progress' }>) => void
}

interface Pending {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
  readonly report: StepReport | undefined
  /** A line of the call arrived: moves its deadline on, on a call that has a `longestMs`. */
  readonly working: () => void
}

export function createGatherAsker (post: (message: FromHost) => void): GatherAsker {
  let next = 1
  const pending = new Map<number, Pending>()
  return {
    async ask (ask, signal) {
      signal?.throwIfAborted()
      const id = next++
      const quietMs = Math.max(1, Math.min(MAX_GATHER_MS, Math.floor(ask.deadlineMs)))
      // What main is told: the most the call may take. Silence is judged here, and ends it with a cancel.
      const deadlineMs = ask.longestMs === undefined || ask.report === undefined ? quietMs : Math.max(quietMs, Math.min(MAX_GATHER_MS, Math.floor(ask.longestMs)))
      return await new Promise<unknown>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const onAbort = (): void => {
          if (!pending.delete(id)) return
          clearTimeout(timer)
          post({ type: 'gather-cancel', id })
          reject(signal?.reason)
        }
        const settle = (finish: () => void): void => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          finish()
        }
        const startedAt = Date.now()
        let movedAt = Number.NEGATIVE_INFINITY
        const arm = (ms: number): void => {
          clearTimeout(timer)
          timer = setTimeout(() => {
            if (!pending.delete(id)) return
            post({ type: 'gather-cancel', id, ...(deadlineMs > quietMs ? { overdue: true as const } : {}) })
            settle(() => { reject(new GatherCallFailed('timeout', 'the source did not answer in time')) })
          }, ms + REPLY_GRACE_MS)
        }
        const working = (): void => {
          const now = Date.now()
          if (deadlineMs === quietMs || now - movedAt < MOVED_EVERY_MS) return
          movedAt = now
          arm(Math.max(0, Math.min(quietMs, startedAt + deadlineMs - now)))
          ask.moved?.()
        }
        pending.set(id, { report: ask.report, working, resolve: (value) => { settle(() => { resolve(value) }) }, reject: (error) => { settle(() => { reject(error) }) } })
        arm(quietMs)
        signal?.addEventListener('abort', onAbort, { once: true })
        post({ type: 'gather-call', id, row: ask.row, onBehalfOf: ask.onBehalfOf, partition: ask.partition, deadlineMs, call: ask.call, ...(ask.origin === undefined ? {} : { origin: ask.origin }), ...(ask.unspaced === true ? { unspaced: true as const } : {}), ...(ask.route === undefined ? {} : { route: ask.route }), ...(ask.report === undefined ? {} : { progress: true as const }) })
      })
    },
    progress (message) {
      if (message.kind !== 'gather') return
      const held = pending.get(message.id)
      try {
        held?.working()
        held?.report?.(message.detail, message.fraction)
      } catch {
        // A step that cannot take a line is not the call's failure.
      }
    },
    reply (message) {
      const held = pending.get(message.id)
      if (held === undefined) return
      pending.delete(message.id)
      if (message.ok) held.resolve(message.value)
      else held.reject(new GatherCallFailed(GATHER_FAILURES.includes(message.code) ? message.code : 'unavailable', `the source answered ${message.code}`))
    }
  }
}
