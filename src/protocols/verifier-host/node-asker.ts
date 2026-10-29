// The host's way to an Ethereum node that only main can reach: a call is a message with an id, and the answer is main's `code-reply`.
// A reply that never comes is the failure to expect, so every call has a deadline here as well as in main, and a caller that gives
// up tells main to stop (`code-cancel`).

import { CODE_CALL_FAILURES, ETH_READONLY_CODE, MAX_CODE_CALL_MS } from './protocol.js'
import type { CodeCallFailure, FromHost, ToHost } from './protocol.js'

/** How long past its own deadline a call waits for main's answer before it counts as lost. */
const REPLY_GRACE_MS = 2_000

/** Main's answer to a call was a failure, or none came in time. */
export class NodeCallFailed extends Error {
  constructor (readonly code: CodeCallFailure, message: string) {
    super(message)
  }
}

export interface NodeCall {
  readonly fn: string
  readonly args: readonly unknown[]
  /** The handle main gave the node. */
  readonly provider: string
  /** Whom the call serves: "load of bisq.eth". */
  readonly onBehalfOf: string
  readonly deadlineMs: number
}

export interface NodeAsker {
  /** Resolves with the value main answered. Rejects with `NodeCallFailed`, or with the signal's reason when the caller gave up. */
  ask: (call: NodeCall, signal?: AbortSignal) => Promise<unknown>
  /** Main's answer to a call. One for a call that is not open is dropped. */
  reply: (message: Extract<ToHost, { type: 'code-reply' }>) => void
}

interface Pending {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
}

export function createNodeAsker (post: (message: FromHost) => void): NodeAsker {
  let next = 1
  const pending = new Map<number, Pending>()
  return {
    async ask (call, signal) {
      signal?.throwIfAborted()
      const id = next++
      const deadlineMs = Math.max(1, Math.min(MAX_CODE_CALL_MS, Math.floor(call.deadlineMs)))
      return await new Promise<unknown>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const onAbort = (): void => {
          if (!pending.delete(id)) return
          clearTimeout(timer)
          post({ type: 'code-cancel', id })
          reject(signal?.reason)
        }
        const settle = (finish: () => void): void => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          finish()
        }
        pending.set(id, { resolve: (value) => { settle(() => { resolve(value) }) }, reject: (error) => { settle(() => { reject(error) }) } })
        timer = setTimeout(() => {
          if (!pending.delete(id)) return
          post({ type: 'code-cancel', id })
          settle(() => { reject(new NodeCallFailed('timeout', 'the node did not answer in time')) })
        }, deadlineMs + REPLY_GRACE_MS)
        signal?.addEventListener('abort', onAbort, { once: true })
        post({ type: 'code-call', id, code: ETH_READONLY_CODE, fn: call.fn, args: call.args, deadlineMs, onBehalfOf: call.onBehalfOf, provider: call.provider })
      })
    },
    reply (message) {
      const held = pending.get(message.id)
      if (held === undefined) return
      pending.delete(message.id)
      if (message.ok) held.resolve(message.value)
      else held.reject(new NodeCallFailed(CODE_CALL_FAILURES.includes(message.code) ? message.code : 'unavailable', `the node answered ${message.code}`))
    }
  }
}
