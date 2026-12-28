// The host's way to the active row of an address scheme, which only main can reach: a call is a message with an id, and the answer is main's
// `protocol-reply`. A reply that never comes is the failure to expect, so every call has a deadline here as well as in main, and a caller that
// gives up tells main to stop (`protocol-cancel`). The row is never answered here: there is no other way to a row.

import type { StepReport } from '../resolution/progress.js'
import { GATHER_FAILURES, MAX_GATHER_MS } from './protocol.js'
import type { FromHost, GatherFailure, ProtocolCall, ToHost, TunnelRoute } from './protocol.js'

/** How long past its own deadline a call waits for main's answer before it counts as lost. */
const REPLY_GRACE_MS = 2_000

/** Main's answer to a call was a failure, or none came in time. */
export class ProtocolCallFailed extends Error {
  override readonly name = 'ProtocolCallFailed'

  constructor (readonly code: GatherFailure, message: string) {
    super(message)
  }
}

export interface ProtocolAsk {
  /** The handle of the row to ask, as `protocol-schemes` named it. */
  readonly row: string
  readonly scheme: string
  readonly call: ProtocolCall
  /** Whom the call serves: "load of fixproto://hello". */
  readonly onBehalfOf: string
  /** The opaque key of the profile space the load is made for, with every call, so main can hold a mount to the space it was made in. */
  readonly partition: string
  /** The partition the key was made from, when it is a website's origin; main stamps it with the generation of the site (`ProtocolCallMessage.origin`). */
  readonly origin?: string
  /** The load has no profile space, so `partition` is a key made for it alone (`ProtocolCallMessage.unspaced`). On a `mount`. */
  readonly unspaced?: true
  readonly deadlineMs: number
  /** The tunnel the load is made in, with every call of it: main asks the row's instance on that tunnel. Absent for a load on the direct route. */
  readonly route?: TunnelRoute
  /** The scope of the load, as the shell stamped it on the request: main takes a call to a row a site serves for its own pages only with the live token of that site's scope. */
  readonly scope?: string
  /** The step the load lists for this call: the row's lines of what it is doing are shown on it. Absent for a call nobody watches, and then main is not asked for the lines. */
  readonly report?: StepReport
}

export interface ProtocolAsker {
  /** Resolves with the value main answered. Rejects with `ProtocolCallFailed`, or with the signal's reason when the caller gave up. */
  ask: (ask: ProtocolAsk, signal?: AbortSignal) => Promise<unknown>
  /** Main's answer to a call. One for a call that is not open is dropped. */
  reply: (message: Extract<ToHost, { type: 'protocol-reply' }>) => void
  /** A line the row says of what it is doing for an open call, handed to that call's report; one for a call that is not open, or has no report, is dropped. */
  progress: (message: Extract<ToHost, { type: 'call-progress' }>) => void
}

interface Pending {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
  readonly report: StepReport | undefined
}

export function createProtocolAsker (post: (message: FromHost) => void): ProtocolAsker {
  let next = 1
  const pending = new Map<number, Pending>()
  return {
    async ask (ask, signal) {
      signal?.throwIfAborted()
      const id = next++
      const deadlineMs = Math.max(1, Math.min(MAX_GATHER_MS, Math.floor(ask.deadlineMs)))
      return await new Promise<unknown>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const onAbort = (): void => {
          if (!pending.delete(id)) return
          clearTimeout(timer)
          post({ type: 'protocol-cancel', id })
          reject(signal?.reason)
        }
        const settle = (finish: () => void): void => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          finish()
        }
        pending.set(id, { report: ask.report, resolve: (value) => { settle(() => { resolve(value) }) }, reject: (error) => { settle(() => { reject(error) }) } })
        timer = setTimeout(() => {
          if (!pending.delete(id)) return
          post({ type: 'protocol-cancel', id })
          settle(() => { reject(new ProtocolCallFailed('timeout', 'the integration did not answer in time')) })
        }, deadlineMs + REPLY_GRACE_MS)
        signal?.addEventListener('abort', onAbort, { once: true })
        post({ type: 'protocol-call', id, row: ask.row, scheme: ask.scheme, onBehalfOf: ask.onBehalfOf, partition: ask.partition, deadlineMs, call: ask.call, ...(ask.origin === undefined ? {} : { origin: ask.origin }), ...(ask.unspaced === true ? { unspaced: true as const } : {}), ...(ask.scope === undefined ? {} : { scope: ask.scope }), ...(ask.route === undefined ? {} : { route: ask.route }), ...(ask.report === undefined ? {} : { progress: true as const }) })
      })
    },
    progress (message) {
      if (message.kind !== 'protocol') return
      try {
        pending.get(message.id)?.report?.(message.detail, message.fraction)
      } catch {
        // A step that cannot take a line is not the call's failure.
      }
    },
    reply (message) {
      const held = pending.get(message.id)
      if (held === undefined) return
      pending.delete(message.id)
      if (message.ok) held.resolve(message.value)
      else held.reject(new ProtocolCallFailed(GATHER_FAILURES.includes(message.code) ? message.code : 'unavailable', `the integration answered ${message.code}`))
    }
  }
}
