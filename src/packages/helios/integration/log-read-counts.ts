// How the reads of logs over a range of blocks end, counted by chain for the bug report: counts only, never an address, a topic or a range. The page counts each read it answers and tells its package's
// main side with `logReadReport`, which keeps the counts (`createLogReadCounts`) and states them as the package's section of the report (`../main/report-section.ts`). The stand-in node of a test build counts
// through the same functions, so what a spec reads of the report is what a page's reads leave. Plain, so the page and the main side read one definition.
import { LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW, LOG_RANGE_TOO_WIDE } from './eth-rpc-params.js'
import type { EthRpcReply } from './eth-rpc.js'

/** The chains whose log reads are counted: Ethereum's and Gnosis Chain's. A test network's are not. */
export type LogReadChain = 'ethereum' | 'gnosis'

/** `split` is an answer the light client checked in several pieces; `tooWide`, `tooSlow` and `tooLarge` are the three ways a range is refused in words. */
export type LogReadOutcome = 'answered' | 'split' | 'tooWide' | 'tooSlow' | 'tooLarge' | 'failed'

export type LogReadCounts = Readonly<Record<LogReadChain, Readonly<Record<LogReadOutcome, number>>>>

/** Notes how a read ended; it never throws. */
export type NoteLogRead = (chain: LogReadChain, outcome: LogReadOutcome) => void | Promise<void>

export const LOG_READ_CHAINS: readonly LogReadChain[] = ['ethereum', 'gnosis']
export const LOG_READ_OUTCOMES: readonly LogReadOutcome[] = ['answered', 'split', 'tooWide', 'tooSlow', 'tooLarge', 'failed']

const none = (): Record<LogReadOutcome, number> => ({ answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 })

/** The chain a network's log reads are counted under: Ethereum's own (no network named) and Gnosis Chain's; a test network's reads are counted under none. */
export const logReadChainOf = (network: string | undefined): LogReadChain | undefined => network === undefined ? 'ethereum' : network === 'gnosis' ? 'gnosis' : undefined

/** The counts of a run: `note` adds one, `read` is a copy as they stand. A chain or an outcome it does not know is not counted. */
export function createLogReadCounts (): { readonly note: (chain: LogReadChain, outcome: LogReadOutcome) => void, readonly read: () => LogReadCounts } {
  const counts: Record<LogReadChain, Record<LogReadOutcome, number>> = { ethereum: none(), gnosis: none() }
  return {
    note: (chain, outcome) => {
      if (LOG_READ_CHAINS.includes(chain) && LOG_READ_OUTCOMES.includes(outcome)) counts[chain][outcome] += 1
    },
    read: () => ({ ethereum: { ...counts.ethereum }, gnosis: { ...counts.gnosis } })
  }
}

/** How a reply to a log query ended. */
export function logReadOutcome (reply: EthRpcReply): LogReadOutcome {
  if (reply.ok) return (reply.answeredBy.pieces ?? 1) > 1 ? 'split' : 'answered'
  if (reply.failure !== 'refused') return 'failed'
  if (reply.reason.includes(LOG_RANGE_TOO_WIDE)) return 'tooWide'
  if (reply.reason.includes(LOG_RANGE_TOO_SLOW)) return 'tooSlow'
  if (reply.reason.includes(LOG_RANGE_TOO_LARGE)) return 'tooLarge'
  return 'failed'
}

/** Notes a read, and never lets a note that failed fail the read: the counts are for the report. */
async function told (note: NoteLogRead, chain: LogReadChain, outcome: LogReadOutcome): Promise<void> {
  try {
    await note(chain, outcome)
  } catch {
    // A read that ended is answered whatever became of its count.
  }
}

/** Asks for the logs and notes how the read ended, whether the answer came or the ask itself failed. A read of a function that is not `getLogs`, or on a chain that is not counted, is asked and nothing more. */
export async function countedLogRead (note: NoteLogRead | undefined, chain: LogReadChain | undefined, fn: string, ask: () => Promise<EthRpcReply>): Promise<EthRpcReply> {
  if (note === undefined || chain === undefined || fn !== 'getLogs') return await ask()
  let reply: EthRpcReply
  try {
    reply = await ask()
  } catch (error) {
    await told(note, chain, 'failed')
    throw error
  }
  await told(note, chain, logReadOutcome(reply))
  return reply
}

/** The keys of the report the page makes of one read that ended: the chain and the outcome, two closed words. */
const CHAIN_KEY = 'logReadChain'
const OUTCOME_KEY = 'logReadOutcome'

/** What the page tells its package when a log read ends: the chain and the outcome as two words, which the package takes only when both are ones it counts. */
export const logReadReport = (chain: LogReadChain, outcome: LogReadOutcome): Readonly<Record<string, string>> => ({ [CHAIN_KEY]: chain, [OUTCOME_KEY]: outcome })

/** The read a report tells of, or undefined for a report that is not one or names a chain or an outcome that is not counted. */
export function logReadOfReport (report: Readonly<Record<string, string | number | boolean>>): { readonly chain: LogReadChain, readonly outcome: LogReadOutcome } | undefined {
  const chain = report[CHAIN_KEY]
  const outcome = report[OUTCOME_KEY]
  const knownChain = LOG_READ_CHAINS.find((each) => each === chain)
  const knownOutcome = LOG_READ_OUTCOMES.find((each) => each === outcome)
  return knownChain === undefined || knownOutcome === undefined ? undefined : { chain: knownChain, outcome: knownOutcome }
}
