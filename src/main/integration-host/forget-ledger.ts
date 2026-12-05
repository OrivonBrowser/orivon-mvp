// The file a forget sender writes down what it would lose when the browser quits (`forget-sender.ts`): for each integration, the stamps of the spaces it was handed (those it may hold data
// under apart), and the ones it still has to be told are retired. The stamps are the salted hashes the integrations see, so the file names no site; clearing cached data retires every one of
// them and empties it. The first line is the whole state; a stamp handed after it is one line appended, so a site never makes the browser rewrite the file, and the lines are folded into a
// new first line when the sender next writes it down whole. A line the quit cut short is not read. A file that cannot be read holds nothing, and one that cannot be written leaves the
// sender as it was. No Electron.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isPartition } from '../../integrations/host-protocol.js'
import { MAX_HANDED, MAX_KEPT, MAX_LEDGER_PRINCIPALS, MAX_OWED } from './forget-sender.js'
import type { ForgetLedger, LedgerNote, LedgerState } from './forget-sender.js'

const VERSION = 1
/** The longest principal a record may name: the one the host admits (`code-partitions.ts`). */
const MAX_PRINCIPAL = 200

function recordsOf (value: unknown, limit: number): Record<string, string[]> {
  const records: Record<string, string[]> = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return records
  for (const [principal, spaces] of Object.entries(value)) {
    if (Object.keys(records).length >= MAX_LEDGER_PRINCIPALS) break
    if (principal.length === 0 || principal.length > MAX_PRINCIPAL || !Array.isArray(spaces)) continue
    records[principal] = (spaces as unknown[]).filter(isPartition).slice(-limit)
  }
  return records
}

/** The integrations a record says are owed the clear: names of the length the host admits, at most as many as a ledger holds. */
function namesOf (value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return (value as unknown[]).filter((name): name is string => typeof name === 'string' && name.length > 0 && name.length <= MAX_PRINCIPAL).slice(0, MAX_LEDGER_PRINCIPALS)
}

/** What a line of stamps handed after the first one says, or nothing for a line that is not one. */
function noteOf (line: string): LedgerNote | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    if (!Array.isArray(parsed) || parsed.length !== 3) return undefined
    const [principal, space, keeping] = parsed as unknown[]
    if (typeof principal !== 'string' || principal.length === 0 || principal.length > MAX_PRINCIPAL || !isPartition(space)) return undefined
    return { principal, space, keeping: keeping === 1 }
  } catch {
    return undefined
  }
}

/** The state with `notes` folded in, as the sender holds them: the newest of a principal's stamps last, and the bounds the sender keeps. */
function folded (state: LedgerState, notes: readonly LedgerNote[]): LedgerState {
  const handed: Record<string, string[]> = Object.fromEntries(Object.entries(state.handed).map(([principal, spaces]) => [principal, [...spaces]]))
  const kept: Record<string, string[]> = Object.fromEntries(Object.entries(state.kept ?? {}).map(([principal, spaces]) => [principal, [...spaces]]))
  for (const { principal, space, keeping } of notes) {
    if (handed[principal] === undefined && Object.keys(handed).length >= MAX_LEDGER_PRINCIPALS) continue
    handed[principal] = [...(handed[principal] ?? []).filter((held) => held !== space), space].slice(-(MAX_HANDED + MAX_KEPT))
    if (keeping) kept[principal] = [...(kept[principal] ?? []).filter((held) => held !== space), space].slice(-MAX_KEPT)
  }
  return { handed, ...(Object.keys(kept).length === 0 ? {} : { kept }), owed: state.owed, ...(state.owedAll === undefined ? {} : { owedAll: state.owedAll }) }
}

/** The ledger kept in the file at `path`. */
export function fileLedger (path: string): ForgetLedger {
  const whole = (state: LedgerState): string => JSON.stringify({ version: VERSION, handed: state.handed, ...(state.kept === undefined || Object.keys(state.kept).length === 0 ? {} : { kept: state.kept }), owed: state.owed, ...(state.owedAll === undefined || state.owedAll.length === 0 ? {} : { owedAll: state.owedAll }) })
  return {
    load: (): LedgerState => {
      try {
        const [first, ...later] = readFileSync(path, 'utf8').split('\n')
        const parsed: unknown = JSON.parse(first ?? '')
        if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== VERSION) return { handed: {}, owed: {} }
        const { handed, kept, owed, owedAll } = parsed as { handed?: unknown, kept?: unknown, owed?: unknown, owedAll?: unknown }
        const keptRecords = recordsOf(kept, MAX_KEPT)
        const clears = namesOf(owedAll)
        const notes = later.map(noteOf).filter((note): note is LedgerNote => note !== undefined)
        return folded({ handed: recordsOf(handed, MAX_HANDED + MAX_KEPT), ...(Object.keys(keptRecords).length === 0 ? {} : { kept: keptRecords }), owed: recordsOf(owed, MAX_OWED), ...(clears.length === 0 ? {} : { owedAll: clears }) }, notes)
      } catch {
        return { handed: {}, owed: {} }
      }
    },
    save: (state) => { writeFileAtomic(path, `${whole(state)}\n`) },
    note: ({ principal, space, keeping }) => {
      // A first stamp writes the file whole, so every later line has a first line to follow.
      if (!existsSync(path)) writeFileAtomic(path, `${whole({ handed: {}, owed: {} })}\n`)
      appendFileSync(path, `${JSON.stringify([principal, space, keeping ? 1 : 0])}\n`)
    }
  }
}
