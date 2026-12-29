// Reads of the chain for one request, through the `use` of the call being answered, with the word of whether each answer was proven. One deadline covers every
// read, and a read that was refused, was late or had no node is left out, never filled in.
import type { CodeHandle, OrivonUse } from '../../../../contracts/index.js'
import { readCodeOf } from './chain-codes.js'

/** What a node answered, and whether it said it checked this very answer. */
export interface ProvenAnswer {
  readonly value: unknown
  readonly proven: boolean
  readonly block?: number
}

export interface ChainCall {
  /** The call the reads are made for. */
  readonly use: OrivonUse
  readonly signal?: AbortSignal
  /** When the call is over, in milliseconds since the epoch. */
  readonly deadlineAt?: number
}

export interface Reading {
  /** Resolves when the deadline passes or the call is no longer wanted. */
  readonly expired: Promise<'expired'>
  /** Whether it already has. */
  readonly over: () => boolean
  /** Undefined for a chain with no node, a refusal or a node that answers no such function. */
  readonly ask: (fn: string, args: readonly unknown[]) => Promise<ProvenAnswer | undefined>
  readonly close: () => void
}

const isAnswer = (value: unknown): value is ProvenAnswer => typeof value === 'object' && value !== null && 'value' in value && 'proven' in value

/** Opens reads of `chainId` for `call`, at most `budgetMs` long. `proof` 'only' passes over a node that cannot prove. */
export function openChain (call: ChainCall, chainId: number, budgetMs: number, proof: 'with' | 'only'): Reading {
  const deadlineMs = Math.max(1, Math.min(budgetMs, (call.deadlineAt ?? Number.POSITIVE_INFINITY) - Date.now()))
  let finish: (value: 'expired') => void = () => {}
  const expired = new Promise<'expired'>((resolve) => { finish = resolve })
  let over = false
  const stop = (): void => { over = true; finish('expired') }
  const timer = setTimeout(stop, deadlineMs)
  if (call.signal?.aborted === true) stop()
  else call.signal?.addEventListener('abort', stop, { once: true })
  const code = readCodeOf(chainId)
  let handle: Promise<CodeHandle | null> | undefined
  const ask = async (fn: string, args: readonly unknown[]): Promise<ProvenAnswer | undefined> => {
    if (code === undefined || over) return undefined
    const run = (async () => {
      const found = await (handle ??= call.use(code, { proof }))
      const read = found?.[fn]
      if (typeof read !== 'function') return undefined
      const answer: unknown = await (read as (...given: unknown[]) => Promise<unknown>)(...args)
      return isAnswer(answer) && (proof !== 'only' || answer.proven === true) ? answer : undefined
    })().catch(() => undefined)
    return await Promise.race([run, expired.then(() => undefined)])
  }
  return {
    expired,
    over: () => over,
    ask,
    close: () => {
      clearTimeout(timer)
      call.signal?.removeEventListener('abort', stop)
      over = true
    }
  }
}
