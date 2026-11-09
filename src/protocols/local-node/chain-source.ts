// How the node's process asks main for the chain: one function of the chain's standard code at a time over the parent port, answered with the
// same id. A call whose answer is no longer wanted (the import timed out) is forgotten, so an answer that comes later is dropped, and main
// answers each call exactly once. Nothing here retries: a transaction is asked once.

import { chainCallFits } from './chain-limits.js'
import type { ParentChannel } from './route-source.js'
import { CHAIN_FAILURES } from './protocol.js'
import type { ChainAnswer, ChainFailure, ChainResult } from './protocol.js'

const FAILURES: ReadonlySet<unknown> = new Set(CHAIN_FAILURES)

/** What main answered, read as the answer of a process that must not trust it: a failure it does not know is `unavailable`. */
function resultOf (message: { readonly ok: boolean, readonly value?: unknown, readonly failure?: unknown }): ChainResult {
  if (message.ok) return { ok: true, value: message.value }
  return { ok: false, failure: FAILURES.has(message.failure) ? message.failure as ChainFailure : 'unavailable' }
}

export function createParentChain (channel: ParentChannel): ChainAnswer {
  let nextId = 0
  const waiting = new Map<number, (result: ChainResult) => void>()

  channel.listen((message) => {
    if (message.type !== 'chain-reply') return
    const done = waiting.get(message.id)
    if (done === undefined) return
    waiting.delete(message.id)
    done(resultOf(message))
  })

  return async (fn, args, signal) => await new Promise<ChainResult>((resolve) => {
    if (signal.aborted) {
      resolve({ ok: false, failure: 'closed' })
      return
    }
    // Main would hold the whole call before it could look at it, so a call over the bound is refused here and never posted.
    if (!chainCallFits(args)) {
      resolve({ ok: false, failure: 'invalid' })
      return
    }
    nextId += 1
    const id = nextId
    waiting.set(id, resolve)
    signal.addEventListener('abort', () => { if (waiting.delete(id)) resolve({ ok: false, failure: 'closed' }) }, { once: true })
    channel.post({ type: 'chain-call', id, fn, args })
  })
}
