// Answers the calls the Swarm node makes for the chain: the node's one import of the browser, over the package's own call of the chain's code (`chain-use.ts`). The node is
// Orivon's own code around a program that hostile peers can steer, so it is treated as one that may ask for anything: only the functions it was told to serve are answered, at
// most `MAX_OPEN_CHAIN_CALLS` at a time, each stopped when it has taken `CHAIN_CALL_TIMEOUT_MS` or when the node is gone, and each is sent once and never retried (a transaction
// asked twice is sent twice). The call the package makes holds the code: until a provider answers it, a call is `unavailable`, which the node reads as "not configured". A transaction
// is first put to the broadcast gate (`node-broadcast-gate.ts`); one it refuses is answered `denied`, which the node reads as a failed broadcast, and never reaches the call.

import { CHAIN_CALL_TIMEOUT_MS, CHAIN_FAILURES } from '../../../protocols/local-node/protocol.js'
import type { ChainFailure, ChainResult } from '../../../protocols/local-node/protocol.js'
import type { StandardRouter } from '../../../main/standards/standard-router.js'
import type { BroadcastGate } from './node-broadcast-gate.js'

/** The caller the router sees: the browser, for a read no site and no tab asked for. */
export const NODE_CHAIN_PRINCIPAL = 'internal:browser'
/** The node has one thread and waits on each call, so a process that has more than a few open is not one. */
export const MAX_OPEN_CHAIN_CALLS = 8
/** The function that sends a transaction, the one call the gate decides. */
const BROADCAST_FUNCTION = 'sendRawTransaction'

export interface NodeChainCall {
  readonly id: number
  readonly fn: string
  readonly args: readonly unknown[]
}

export interface NodeChainDeps {
  /** The standards' router; undefined until the standards exist. */
  readonly router: () => Pick<StandardRouter, 'callInternal'> | undefined
  /** The code the calls go to. */
  readonly code: string
  /** The functions of it that may be asked: nothing else is passed to the router. */
  readonly functions: ReadonlySet<string>
  /** Decides whether a transaction the node sends is broadcast. Required: a node that may send what it likes is not a state this builds. */
  readonly broadcast: BroadcastGate
  readonly timeoutMs?: number
}

/** How the calls of this run ended, by function and outcome: `ok`, a failure's code, or `oversized` for a call dropped for its size. A function the node was not allowed to ask is counted as `other`. */
export type ChainCallCounts = Readonly<Record<string, Readonly<Record<string, number>>>>

export interface NodeChainAnswerer {
  /** Makes the call and gives its outcome to `reply`, once, unless `stop` came first. */
  answer: (call: NodeChainCall, reply: (result: ChainResult) => void) => void
  /** Counts a call of `fn` that main dropped for its size before reading it; nothing is answered. */
  dropped: (fn: string) => void
  /** The process is gone: every call in flight is stopped and none is replied. */
  stop: () => void
  /** The calls answered so far, counted by function and outcome. A call stopped by `stop` is not counted: nobody was told its outcome. */
  counts: () => ChainCallCounts
}

const FAILURES: ReadonlySet<unknown> = new Set(CHAIN_FAILURES)

export function failureOf (error: unknown): ChainFailure {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return FAILURES.has(code) ? code as ChainFailure : 'unavailable'
}

interface OpenCall {
  readonly controller: AbortController
  readonly timer: ReturnType<typeof setTimeout>
  cancelled: boolean
}

export function createNodeChainAnswerer (deps: NodeChainDeps): NodeChainAnswerer {
  const open = new Set<OpenCall>()
  const timeoutMs = deps.timeoutMs ?? CHAIN_CALL_TIMEOUT_MS
  const tally = new Map<string, Map<string, number>>()
  const note = (fn: string, outcome: string): void => {
    const name = deps.functions.has(fn) ? fn : 'other'
    const outcomes = tally.get(name) ?? new Map<string, number>()
    outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1)
    tally.set(name, outcomes)
  }
  const count = (fn: string, result: ChainResult): void => { note(fn, result.ok ? 'ok' : result.failure) }

  return {
    answer (call, reply) {
      const answered = (result: ChainResult): void => { count(call.fn, result); reply(result) }
      if (!deps.functions.has(call.fn)) {
        answered({ ok: false, failure: 'invalid' })
        return
      }
      if (open.size >= MAX_OPEN_CHAIN_CALLS) {
        answered({ ok: false, failure: 'limit' })
        return
      }
      const router = deps.router()
      if (router === undefined) {
        answered({ ok: false, failure: 'unavailable' })
        return
      }
      if (call.fn === BROADCAST_FUNCTION && !deps.broadcast.check(call.args.length === 1 ? call.args[0] : undefined).allowed) {
        answered({ ok: false, failure: 'denied' })
        return
      }
      const controller = new AbortController()
      let held: OpenCall | undefined
      const finish = (result: ChainResult): void => {
        if (held === undefined || !open.delete(held)) return
        clearTimeout(held.timer)
        if (!held.cancelled) answered(result)
      }
      const timer = setTimeout(() => { controller.abort(); finish({ ok: false, failure: 'timeout' }) }, timeoutMs)
      // This runs in a page, whose timers are numbers.
      ;(timer as unknown as { unref?: () => void }).unref?.()
      held = { controller, timer, cancelled: false }
      open.add(held)
      router.callInternal(NODE_CHAIN_PRINCIPAL, deps.code, call.fn, call.args, { signal: controller.signal, background: true }).then(
        (value) => { finish({ ok: true, value }) },
        (error: unknown) => { finish({ ok: false, failure: failureOf(error) }) }
      )
    },
    dropped (fn) {
      note(fn, 'oversized')
    },
    stop () {
      for (const call of open) {
        call.cancelled = true
        clearTimeout(call.timer)
        call.controller.abort()
      }
      open.clear()
    },
    counts: () => Object.fromEntries([...tally].map(([fn, outcomes]) => [fn, Object.fromEntries(outcomes)]))
  }
}
