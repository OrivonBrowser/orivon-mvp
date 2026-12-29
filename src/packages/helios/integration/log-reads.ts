// A log query over a range of blocks, asked of the light client one piece at a time: the client proves a log against the receipts of its block, so the cost of a
// query is the blocks that hold a matching log, not the range. README.md's Design notes give the measurements the constants below come from.

import { ASK_SMALLER_RANGE, HEX_BLOCK_NUMBER, LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW } from './eth-rpc-params.js'

/** The first piece, small so that the first measurement of a dense range is cheap; a range of this many blocks or fewer is one piece. */
export const FIRST_PIECE_BLOCKS = 16
/** The widest piece: what a piece holds in memory at once (about 0.26 MB of receipts and block for each block that holds a log on Gnosis Chain, 1.7 MB on Ethereum) and asks of a server's quota. */
export const MAX_PIECE_BLOCKS = 256
/** The narrowest piece the pace asks for, unless fewer blocks are left. */
export const MIN_PIECE_BLOCKS = 4
/** A piece is at most this many times as wide as the one before. */
export const PIECE_GROWTH = 4
/** How long a piece is meant to take. */
export const PIECE_TARGET_MS = 4_000
/** What a piece costs whatever it holds (the server's list of the logs and the client's walk of them): taken off a piece's time before its pace is read, or a range with few logs would read as a slow one. */
export const PIECE_OVERHEAD_MS = 500
/** What is left of a call's time for its reply to reach the caller. */
export const REPLY_MARGIN_MS = 3_000
/** How long a source whose request for a whole range failed is not asked for one again, so that a server that caps ranges costs one failure and not one for each range a page asks. */
export const WHOLE_RETRY_MS = 60_000

/** What `LogReadDeps.whole` gives when the call's time ended while the servers were waited on. */
export const TOO_SLOW = 'too slow'

/** What `convert` throws when the answer has grown past what a page may be given. */
export class AnswerTooLarge extends Error {}

/** A piece that was checked: how many blocks of the range it covered and how long it took. */
export interface CheckedPiece {
  readonly blocks: number
  readonly ms: number
}

export type NextPiece = { readonly blocks: number } | { readonly stop: true }

/**
 * The next piece of `remaining` blocks, or `stop` when the blocks left cannot be checked in what is left of `budgetMs`, going by the pace of the piece before. The
 * pace is the time of a piece less its fixed cost, over the blocks it covered, so a range with logs in a few blocks is not read as a slow one. `work` is the blocks that
 * will be checked when that is fewer than `remaining`: the stretches nothing was named in are not checked.
 */
export function planPiece (remaining: number, spentMs: number, budgetMs: number, last: CheckedPiece | undefined, work: number = remaining): NextPiece {
  if (last === undefined) return { blocks: Math.min(remaining, FIRST_PIECE_BLOCKS) }
  const perBlock = Math.max(0, last.ms - PIECE_OVERHEAD_MS) / last.blocks
  if (spentMs + Math.min(remaining, work) * perBlock > budgetMs) return { stop: true }
  const fitting = perBlock === 0 ? MAX_PIECE_BLOCKS : Math.floor(PIECE_TARGET_MS / perBlock)
  return { blocks: Math.min(remaining, MAX_PIECE_BLOCKS, last.blocks * PIECE_GROWTH, Math.max(MIN_PIECE_BLOCKS, fitting)) }
}

/** The words of a range that cannot be checked in time, as the host says them. */
export const rangeTooSlow = (): string => `eth_getLogs: ${LOG_RANGE_TOO_SLOW}; ${ASK_SMALLER_RANGE}`
/** The words of a range whose logs are more than one answer holds. */
export const rangeTooLarge = (): string => `eth_getLogs: ${LOG_RANGE_TOO_LARGE}; ${ASK_SMALLER_RANGE}`

/** What the read is given: the light client, the clock and what turns a piece into what is handed over. */
export interface LogReadDeps {
  /** Asks the light client for the logs of one filter. */
  readonly request: (filter: Record<string, unknown>) => Promise<unknown>
  /** Waits until the client can answer, so that its start is not counted in the pace of the first piece. */
  readonly ready: () => Promise<void>
  /** Turns one log into what is handed over, and throws when the answer has grown past what a page may be given. */
  readonly convert: (log: unknown) => unknown
  readonly now: () => number
  readonly cancelled?: AbortSignal
  /**
   * Asks the execution servers once for the logs of the whole range, without the client, and gives the blocks they say hold one (`namedBlocks`); `undefined` when they cannot answer
   * the range (a refusal that is the same each time), which is read in pieces, or `TOO_SLOW` when they were still waited on as `waitMs` ended: a wait is no reason to ask a paced
   * server for six requests in place of one. It never throws for either. `waitMs` is a whole number of milliseconds, as a timeout is. The servers are believed in one thing only, that a
   * block holds no log, which a piece the client relays says no better.
   */
  readonly whole?: (filter: Record<string, unknown>, from: number, to: number, waitMs: number) => Promise<readonly number[] | typeof TOO_SLOW | undefined>
}

export type LogRead =
  | { readonly ok: true, readonly logs: readonly unknown[], readonly pieces: number }
  | { readonly ok: false, readonly reason: string }

/** The hexadecimal quantity of a block number. */
const quantity = (block: number): string => `0x${block.toString(16)}`

/** The blocks of `from` to `to` that a server's list of logs says hold one, in order and each once; `undefined` for a list that is not one of logs of that range, which is no answer. */
export function namedBlocks (answer: unknown, from: number, to: number): readonly number[] | undefined {
  if (!Array.isArray(answer)) return undefined
  const blocks = new Set<number>()
  for (const log of answer as unknown[]) {
    const tag = typeof log === 'object' && log !== null ? (log as { blockNumber?: unknown }).blockNumber : undefined
    if (typeof tag !== 'string' || !HEX_BLOCK_NUMBER.test(tag)) return undefined
    const block = Number(BigInt(tag))
    if (block < from || block > to) return undefined
    blocks.add(block)
  }
  return [...blocks].sort((a, b) => a - b)
}

/**
 * The logs of blocks `from` to `to` of `filter`, checked piece by piece. Every log is one the client returned for its piece, so each is checked against the receipts of
 * its block as in a query made whole; a range that cannot be checked in `budgetMs` (counted from `startedAt`) is refused, never answered in part.
 * `convert` throwing `AnswerTooLarge` ends the read as a range whose logs are more than one answer holds.
 * When `deps.whole` names the blocks that hold a log, a range with none is answered with no piece, and only the pieces that hold one of them are asked of the client: a
 * server's list tells where to look and is never what the page is given.
 */
export async function readLogs (filter: Record<string, unknown>, from: number, to: number, startedAt: number, budgetMs: number, deps: LogReadDeps): Promise<LogRead> {
  const total = to - from + 1
  if (total > FIRST_PIECE_BLOCKS) await deps.ready()
  const waitMs = Math.floor(budgetMs - (deps.now() - startedAt))
  const asked = deps.whole === undefined || total <= FIRST_PIECE_BLOCKS || waitMs <= 0 ? undefined : await deps.whole({ ...filter, fromBlock: quantity(from), toBlock: quantity(to) }, from, to, waitMs)
  if (asked === TOO_SLOW) return { ok: false, reason: rangeTooSlow() }
  const named = asked
  if (named?.length === 0) return { ok: true, logs: [], pieces: 1 }
  const logs: unknown[] = []
  let next = from
  let pieces = 0
  let last: CheckedPiece | undefined
  while (next <= to) {
    deps.cancelled?.throwIfAborted()
    const ahead = named?.filter((block) => block >= next).length
    if (ahead === 0) break
    const plan = planPiece(to - next + 1, deps.now() - startedAt, budgetMs, last, ahead === undefined || last === undefined ? undefined : ahead * last.blocks)
    if ('stop' in plan) return { ok: false, reason: rangeTooSlow() }
    const end = next + plan.blocks - 1
    if (named !== undefined && !named.some((block) => block >= next && block <= end)) {
      next = end + 1
      continue
    }
    const began = deps.now()
    const answer = await deps.request({ ...filter, fromBlock: quantity(next), toBlock: quantity(end) })
    last = { blocks: plan.blocks, ms: deps.now() - began }
    if (!Array.isArray(answer)) throw new Error('the light client answered a log query with something that is not a list')
    try {
      for (const log of answer as unknown[]) logs.push(deps.convert(log))
    } catch (error) {
      if (error instanceof AnswerTooLarge) return { ok: false, reason: rangeTooLarge() }
      throw error
    }
    pieces += 1
    next = end + 1
  }
  return { ok: true, logs, pieces }
}
