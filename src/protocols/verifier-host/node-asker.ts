// The host's way to an Ethereum node or an installed name resolver that only main can reach: a call is a message with an id, and the
// answer is main's `code-reply`. A reply that never comes is the failure to expect, so every call has a deadline here as well as in
// main, and a caller that gives up tells main to stop (`code-cancel`). One asker serves every kind of call, so ids never repeat.

import { USE_LIMITS } from '../../contracts/index.js'
import type { StepReport } from '../resolution/progress.js'
import { CODE_CALL_FAILURES, ETH_READONLY_CODE, MAX_CODE_CALL_MS } from './protocol.js'
import type { CodeCallFailure, FromHost, ToHost, TunnelRoute } from './protocol.js'

type CalledCode = Extract<FromHost, { type: 'code-call' }>['code']

/** How long past its own deadline a call waits for main's answer before it counts as lost. */
const REPLY_GRACE_MS = 2_000

/** The most calls in no lane the host has open with main at once: the standards' limit on calls in flight on one code, which all of this host's calls count against. */
const MAX_OPEN_CALLS = USE_LIMITS.inFlightPerCode

/**
 * The most calls in the page lane the host has open with main at once, beside `MAX_OPEN_CALLS`: main counts them apart, so the load of a page the person
 * opened never waits here behind the lookups a page's own files caused. Provisional: it follows the router's count for the lane.
 */
const MAX_OPEN_PAGE_CALLS = 8

type Place = 'page' | 'other'
const PLACES: readonly Place[] = ['page', 'other']
const ROOM: Readonly<Record<Place, number>> = { page: MAX_OPEN_PAGE_CALLS, other: MAX_OPEN_CALLS }

/** Main's answer to a call was a failure, or none came in time. */
export class NodeCallFailed extends Error {
  constructor (readonly code: CodeCallFailure, message: string) {
    super(message)
  }
}

export interface NodeCall {
  /** The code called: the read-only Ethereum code when absent. */
  readonly code?: CalledCode
  readonly fn: string
  readonly args: readonly unknown[]
  /** The handle main gave the node or the resolver. */
  readonly provider: string
  /** Whom the call serves: "load of bisq.eth". */
  readonly onBehalfOf: string
  readonly deadlineMs: number
  /** `'page'`: the call serves a page the person asked to open, and main keeps room for it beside the other calls. Absent: any other call. */
  readonly lane?: Extract<FromHost, { type: 'code-call' }>['lane']
  /** The tunnel whose profile the website this call is made for lives in. Absent: the website is in no tunnel's profile. */
  readonly route?: TunnelRoute
  /**
   * Told what the node that answered said of its answer, when main sent it (`code-reply` `proven`), and the handles of the providers a name resolver's own reads went through
   * (`provedBy`): once, before the call resolves.
   */
  readonly proof?: (said: { readonly proven: boolean, readonly block?: number, readonly provedBy?: readonly string[] }) => void
  /** The step the load lists for this call: the provider's lines of what it is doing are shown on it. Absent for a call nobody watches, and then main is not asked for the lines. */
  readonly report?: StepReport
}

export interface NodeAsker {
  /** Resolves with the value main answered. Rejects with `NodeCallFailed`, or with the signal's reason when the caller gave up. */
  ask: (call: NodeCall, signal?: AbortSignal) => Promise<unknown>
  /** Main's answer to a call. One for a call that is not open is dropped. */
  reply: (message: Extract<ToHost, { type: 'code-reply' }>) => void
  /** A line the provider of an open call says of what it is doing, handed to that call's report; one for a call that is not open, or has no report, is dropped. */
  progress: (message: Extract<ToHost, { type: 'call-progress' }>) => void
}

interface Pending {
  readonly place: Place
  /** When the answer stops being wanted: a reply after it is a timeout even when it comes within the grace. */
  readonly until: number
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
  readonly report: StepReport | undefined
  readonly proof: NodeCall['proof']
}

export function createNodeAsker (post: (message: FromHost) => void): NodeAsker {
  let next = 1
  /** The calls main has been sent and has not answered. */
  const pending = new Map<number, Pending>()
  /** The calls waiting for a place in their lane, first come first posted. */
  const queues: Record<Place, Array<() => void>> = { page: [], other: [] }
  const openIn = (place: Place): number => [...pending.values()].filter((held) => held.place === place).length
  const drain = (): void => {
    for (const place of PLACES) {
      while (openIn(place) < ROOM[place]) {
        const start = queues[place].shift()
        if (start === undefined) break
        start()
      }
    }
  }
  return {
    async ask (call, signal) {
      signal?.throwIfAborted()
      const id = next++
      const place: Place = call.lane === 'page' ? 'page' : 'other'
      const queue = queues[place]
      const deadlineMs = Math.max(1, Math.min(MAX_CODE_CALL_MS, Math.floor(call.deadlineMs)))
      const askedAt = Date.now()
      return await new Promise<unknown>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        let waiting = true
        const leaveQueue = (): void => {
          const at = queue.indexOf(start)
          if (at >= 0) queue.splice(at, 1)
          waiting = false
        }
        const settle = (finish: () => void): void => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          finish()
        }
        /** Gives up the call: main is told to stop it only when it was sent. */
        const giveUp = (reason: () => unknown): void => {
          if (waiting) leaveQueue()
          else if (pending.delete(id)) post({ type: 'code-cancel', id })
          else return
          settle(() => { reject(reason()) })
          drain()
        }
        function onAbort (): void { giveUp(() => signal?.reason) }
        function start (): void {
          waiting = false
          pending.set(id, { place, until: askedAt + deadlineMs, report: call.report, proof: call.proof, resolve: (value) => { settle(() => { resolve(value) }); drain() }, reject: (error) => { settle(() => { reject(error) }); drain() } })
          post({ type: 'code-call', id, code: call.code ?? ETH_READONLY_CODE, fn: call.fn, args: call.args, deadlineMs: Math.max(1, deadlineMs - (Date.now() - askedAt)), onBehalfOf: call.onBehalfOf, provider: call.provider, ...(call.report === undefined ? {} : { progress: true as const }), ...(place === 'page' ? { lane: 'page' as const } : {}), ...(call.route === undefined ? {} : { route: call.route }) })
        }
        timer = setTimeout(() => { giveUp(() => new NodeCallFailed('timeout', 'the node did not answer in time')) }, deadlineMs + REPLY_GRACE_MS)
        signal?.addEventListener('abort', onAbort, { once: true })
        queue.push(start)
        drain()
      })
    },
    progress (message) {
      if (message.kind !== 'code') return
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
      if (Date.now() > held.until) held.reject(new NodeCallFailed('timeout', 'the node answered after its deadline'))
      else if (message.ok) {
        try { held.proof?.({ proven: message.proven === true, ...(message.block === undefined ? {} : { block: message.block }), ...(message.provedBy === undefined ? {} : { provedBy: message.provedBy }) }) } catch { /* what a reader does with the proof is not the call's failure */ }
        held.resolve(message.value)
      }
      else held.reject(new NodeCallFailed(CODE_CALL_FAILURES.includes(message.code) ? message.code : 'unavailable', `the node answered ${message.code}`))
    }
  }
}
