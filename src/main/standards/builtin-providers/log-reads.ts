// How reads of logs over a range of blocks ended, counted by chain for the report: counts only, never an address, a topic or a range.

export type LogReadChain = 'ethereum' | 'gnosis'

/** `split` is an answer the light client checked in several pieces; `tooWide`, `tooSlow` and `tooLarge` are the three ways a range is refused in words. */
export type LogReadOutcome = 'answered' | 'split' | 'tooWide' | 'tooSlow' | 'tooLarge' | 'failed'

export type LogReadCounts = Readonly<Record<LogReadChain, Readonly<Record<LogReadOutcome, number>>>>

/** Notes how a read ended; it never throws. */
export type NoteLogRead = (chain: LogReadChain, outcome: LogReadOutcome) => void

const OUTCOMES: readonly LogReadOutcome[] = ['answered', 'split', 'tooWide', 'tooSlow', 'tooLarge', 'failed']
const CHAINS: readonly LogReadChain[] = ['ethereum', 'gnosis']

const none = (): Record<LogReadOutcome, number> => ({ answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 })

export function createLogReadCounts (): { readonly note: NoteLogRead, readonly read: () => LogReadCounts } {
  const counts: Record<LogReadChain, Record<LogReadOutcome, number>> = { ethereum: none(), gnosis: none() }
  return {
    note: (chain, outcome) => {
      if (CHAINS.includes(chain) && OUTCOMES.includes(outcome)) counts[chain][outcome] += 1
    },
    read: () => ({ ethereum: { ...counts.ethereum }, gnosis: { ...counts.gnosis } })
  }
}
