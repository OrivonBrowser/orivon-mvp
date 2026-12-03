// The hand-off between connections that arrive and the app's reads, shared by
// ./node-adapters.ts's plain listener and ./tls-listen-adapter.ts's secure
// one: both keep a bounded queue of ready connections and the reads waiting
// for one, and both end the same way for the same CloseReason.

import type { CloseReason } from '../handles/handle-contracts.js'
import { fail } from '../errors.js'

/**
 * How many connections one listening socket holds that the app has not
 * claimed before it refuses new ones outright, rather than queueing them
 * without limit.
 *
 * NOT THE SPECIFICATION'S OS-LEVEL BACKPRESSURE, and this is a real
 * deviation, flagged rather than smoothed over. handle-contracts.md's
 * conformance item 7 wants the OS listen backlog itself to apply pressure
 * once the app stops reading `connections` -- but vanilla Node `net` accepts
 * a connection and fires `'connection'` unconditionally the moment the OS
 * hands one over; there is no public API to defer the `accept()` syscall
 * itself independent of app readiness (checked against Node's own `lib/
 * net.js`, not assumed -- `pauseOnConnect` pauses an accepted SOCKET's data
 * flow, not the listener's accept loop). This bound is the fallback that
 * keeps an unread `connections` stream from pinning unbounded memory in the
 * main process regardless: past it, a new arrival is reset rather than
 * queued -- see ../README.md, Design notes, for the full reasoning and the
 * open question this is filed under.
 */
export const LISTEN_ACCEPT_QUEUE_LIMIT = 64

/**
 * What a pending or future `accept()` resolves to for a given CloseReason --
 * shared by the waiter-settling code in `end()` and by `accept()` itself
 * for a call arriving after the server is already gone (Rule 3: one
 * implementation of "what does this reason mean to a caller", not two).
 *
 * 'closed'/'sessionEnded' are graceful: the app (or the session) chose to
 * stop, so `accept()` resolves null, the ReadableStream's own EOF signal.
 * Everything else is abrupt, and the CloseReason table
 * (../handles/handle-contracts.ts) requires "every promise the app is
 * currently awaiting on that handle" to REJECT with the terminal reason --
 * a pending `accept()` is exactly such a promise, and the generic handle-
 * table cascade has no reference to this ReadableStream's own pull promise
 * to reject it any other way.
 */
function outcomeFor (reason: CloseReason): { ok: true, value: null } | { ok: false, error: ReturnType<typeof fail> } {
  if (reason === 'closed' || reason === 'sessionEnded') return { ok: true, value: null }
  if (reason === 'failed') return { ok: false, error: fail('internal', 'the listening socket failed') }
  return { ok: false, error: fail('revoked', 'the grant authorising this listen was withdrawn') }
}

export interface AcceptQueue<T, R> {
  /** Connections queued for a read that has not come yet. */
  readonly size: number
  /** True while an `accept()` is waiting, so what is pushed now goes straight to it. */
  readonly reading: boolean
  /** True once `end()` ran: nothing is queued or delivered any more. */
  readonly ended: boolean
  /** Hands `item` to the waiting read, or queues it. The caller has already checked there is room. */
  push: (item: T) => void
  /** Removes a queued `item` that died while it waited, so a later read never gets a dead one. */
  drop: (item: T) => void
  accept: () => Promise<R | null>
  /**
   * Ends the queue as `reason` says: every waiting read settles, every later
   * one settles the same way, and what was still queued is returned for the
   * caller to tear down. A second call returns nothing.
   */
  end: (reason: CloseReason) => T[]
}

/** `wrap` turns one queued item into what `accept()` resolves to, at the moment a read takes it. */
export function createAcceptQueue<T, R> (wrap: (item: T) => R): AcceptQueue<T, R> {
  const queue: T[] = []
  const waiters: Array<{ readonly resolve: (value: R | null) => void, readonly reject: (error: unknown) => void }> = []
  let terminalReason: CloseReason | undefined

  return {
    get size () { return queue.length },
    get reading () { return waiters.length > 0 },
    get ended () { return terminalReason !== undefined },
    push (item) {
      const waiter = waiters.shift()
      if (waiter !== undefined) waiter.resolve(wrap(item))
      else queue.push(item)
    },
    drop (item) {
      const index = queue.indexOf(item)
      if (index !== -1) queue.splice(index, 1)
    },
    accept () {
      const queued = queue.shift()
      if (queued !== undefined) return Promise.resolve(wrap(queued))
      if (terminalReason !== undefined) {
        const outcome = outcomeFor(terminalReason)
        return outcome.ok ? Promise.resolve(outcome.value) : Promise.reject(outcome.error)
      }
      return new Promise((resolve, reject) => { waiters.push({ resolve, reject }) })
    },
    end (reason) {
      if (terminalReason !== undefined) return []
      terminalReason = reason
      const outcome = outcomeFor(reason)
      for (const waiter of waiters.splice(0)) {
        if (outcome.ok) waiter.resolve(outcome.value)
        else waiter.reject(outcome.error)
      }
      return queue.splice(0)
    }
  }
}
