// The host's way to an installed name resolver that only main can reach: a call is a message with an id, and the answer is main's
// `names-reply`. A reply that never comes is the failure to expect, so every call has a deadline here as well as in main, and a caller
// that gives up tells main to stop (`names-cancel`).

import { MAX_NAMES_CALL_MS, NAMES_CALL_FAILURES } from './protocol.js'
import type { FromHost, NamesCallFailure, ToHost } from './protocol.js'

/** How long past its own deadline a call waits for main's answer before it counts as lost. */
const REPLY_GRACE_MS = 2_000

/** Main's answer to a call was a failure, or none came in time. */
export class NamesCallFailed extends Error {
  constructor (readonly code: NamesCallFailure, message: string) {
    super(message)
  }
}

export interface NamesCall {
  /** The handle main gave the resolver. */
  readonly provider: string
  readonly name: string
  /** Whom the call serves: "load of site.fixturens". */
  readonly onBehalfOf: string
  readonly deadlineMs: number
}

export interface NamesAsker {
  /** Resolves with the value main answered. Rejects with `NamesCallFailed`, or with the signal's reason when the caller gave up. */
  ask: (call: NamesCall, signal?: AbortSignal) => Promise<unknown>
  /** Main's answer to a call. One for a call that is not open is dropped. */
  reply: (message: Extract<ToHost, { type: 'names-reply' }>) => void
}

interface Pending {
  /** When the answer stops being wanted: a reply after it is a timeout even when it comes within the grace. */
  readonly until: number
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
}

export function createNamesAsker (post: (message: FromHost) => void): NamesAsker {
  let next = 1
  const pending = new Map<number, Pending>()
  return {
    async ask (call, signal) {
      signal?.throwIfAborted()
      const id = next++
      const deadlineMs = Math.max(1, Math.min(MAX_NAMES_CALL_MS, Math.floor(call.deadlineMs)))
      return await new Promise<unknown>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const onAbort = (): void => {
          if (!pending.delete(id)) return
          clearTimeout(timer)
          post({ type: 'names-cancel', id })
          reject(signal?.reason)
        }
        const settle = (finish: () => void): void => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          finish()
        }
        pending.set(id, { until: Date.now() + deadlineMs, resolve: (value) => { settle(() => { resolve(value) }) }, reject: (error) => { settle(() => { reject(error) }) } })
        // A reply after this finds no open call and is dropped.
        timer = setTimeout(() => {
          if (!pending.delete(id)) return
          post({ type: 'names-cancel', id })
          settle(() => { reject(new NamesCallFailed('timeout', 'the resolver did not answer in time')) })
        }, deadlineMs + REPLY_GRACE_MS)
        signal?.addEventListener('abort', onAbort, { once: true })
        post({ type: 'names-call', id, name: call.name, deadlineMs, onBehalfOf: call.onBehalfOf, provider: call.provider })
      })
    },
    reply (message) {
      const held = pending.get(message.id)
      if (held === undefined) return
      pending.delete(message.id)
      if (Date.now() > held.until) held.reject(new NamesCallFailed('timeout', 'the resolver answered after its deadline'))
      else if (message.ok) held.resolve(message.value)
      else held.reject(new NamesCallFailed(NAMES_CALL_FAILURES.includes(message.code) ? message.code : 'unavailable', `the resolver answered ${message.code}`))
    }
  }
}
