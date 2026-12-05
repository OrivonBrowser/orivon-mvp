// The file a forget sender writes down what it would lose when the browser quits (`forget-sender.ts`): for each host of an integration (its own, and each instance on a tunnel's route), the stamps of the
// spaces it was handed (those it may hold data under apart), the ones it still has to be told are retired, and the hosts owed the clear; a mark beside it says a clear began, and stays until the clear is written down as owed. The stamps are the salted hashes the
// integrations see, so the file names no site; clearing cached data retires every one of them and empties it. The first line is the whole state; a stamp handed after it is one line appended, so a site never makes the browser rewrite the file, and the lines are folded into a
// new first line when the sender next writes it down whole. A line the quit cut short is not read. A file that cannot be read holds nothing, and one that cannot be written leaves the
// sender as it was. No Electron.
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isPartition } from '../../integrations/host-protocol.js'
import { MAX_HANDED, MAX_INSTANCES, MAX_KEPT, MAX_LEDGER_PRINCIPALS, MAX_OWED, MAX_OWED_CLEARS } from './forget-sender.js'
import type { ForgetLedger, LedgerNote, LedgerState } from './forget-sender.js'

const VERSION = 1
/** The longest principal a record may name: the one the host admits (`code-partitions.ts`). */
const MAX_PRINCIPAL = 200
/** The longest host a record may name: a principal and the route of an instance of it (`hostIdOf`). */
const MAX_HOST = MAX_PRINCIPAL + 32

function recordsOf (value: unknown, limit: number, longest = MAX_PRINCIPAL, keep: (each: unknown) => boolean = isPartition): Record<string, string[]> {
  const records: Record<string, string[]> = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return records
  for (const [name, entries] of Object.entries(value)) {
    if (Object.keys(records).length >= MAX_LEDGER_PRINCIPALS) break
    if (name.length === 0 || name.length > longest || !Array.isArray(entries)) continue
    records[name] = (entries as unknown[]).filter(keep).slice(-limit) as string[]
  }
  return records
}

const isHost = (each: unknown): boolean => typeof each === 'string' && each.length > 0 && each.length <= MAX_HOST

/** The hosts a record says are owed the clear: names of the length the host admits, the newest `MAX_OWED_CLEARS` of them (the last written are the last asked). */
function namesOf (value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return (value as unknown[]).filter((name): name is string => isHost(name)).slice(-MAX_OWED_CLEARS)
}

/** What a line of stamps handed after the first one says, or nothing for a line that is not one. */
function noteOf (line: string): LedgerNote | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    if (!Array.isArray(parsed) || parsed.length !== 3) return undefined
    const [principal, space, keeping] = parsed as unknown[]
    if (typeof principal !== 'string' || principal.length === 0 || principal.length > MAX_HOST || !isPartition(space)) return undefined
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
  return { handed, ...(Object.keys(kept).length === 0 ? {} : { kept }), owed: state.owed, ...(state.owedAll === undefined ? {} : { owedAll: state.owedAll }), ...(state.instances === undefined ? {} : { instances: state.instances }) }
}

/** The file beside the ledger at `path` that says a clear is owed to every host and no whole write has been made since. */
export const clearMarkOf = (path: string): string => `${path}.clear`

/** The ledger kept in the file at `path`; `log` is told, in one line of counts, of a failure the ledger cannot report any other way. */
export function fileLedger (path: string, log?: (line: string) => void): ForgetLedger {
  const whole = (state: LedgerState): string => JSON.stringify({ version: VERSION, handed: state.handed, ...(state.kept === undefined || Object.keys(state.kept).length === 0 ? {} : { kept: state.kept }), owed: state.owed, ...(state.owedAll === undefined || state.owedAll.length === 0 ? {} : { owedAll: state.owedAll }), ...(state.instances === undefined || Object.keys(state.instances).length === 0 ? {} : { instances: state.instances }) })
  const mark = clearMarkOf(path)
  /** The hosts the mark names; none for a mark that cannot be read, which still owes the clear to every host the state holds. */
  const namedIn = (): string[] => { try { return namesOf(JSON.parse(readFileSync(mark, 'utf8'))) } catch { return [] } }
  const marked = (): { readonly clearMarked?: readonly string[] } => existsSync(mark) ? { clearMarked: namedIn() } : {}
  return {
    load: (): LedgerState => {
      try {
        const [first, ...later] = readFileSync(path, 'utf8').split('\n')
        const parsed: unknown = JSON.parse(first ?? '')
        if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== VERSION) return { handed: {}, owed: {}, ...marked() }
        const { handed, kept, owed, owedAll, instances } = parsed as { handed?: unknown, kept?: unknown, owed?: unknown, owedAll?: unknown, instances?: unknown }
        const keptRecords = recordsOf(kept, MAX_KEPT, MAX_HOST)
        const clears = namesOf(owedAll)
        const instanceRecords = recordsOf(instances, MAX_INSTANCES, MAX_PRINCIPAL, isHost)
        const notes = later.map(noteOf).filter((note): note is LedgerNote => note !== undefined)
        return { ...folded({ handed: recordsOf(handed, MAX_HANDED + MAX_KEPT, MAX_HOST), ...(Object.keys(keptRecords).length === 0 ? {} : { kept: keptRecords }), owed: recordsOf(owed, MAX_OWED, MAX_HOST), ...(clears.length === 0 ? {} : { owedAll: clears }), ...(Object.keys(instanceRecords).length === 0 ? {} : { instances: instanceRecords }) }, notes), ...marked() }
      } catch {
        return { handed: {}, owed: {}, ...marked() }
      }
    },
    markClear: (hosts) => { writeFileAtomic(mark, `${JSON.stringify(hosts.slice(-MAX_OWED_CLEARS))}\n`) },
    save: (state) => {
      writeFileAtomic(path, `${whole(state)}\n`)
      // A state that names hosts is written while the clear is not over: the mark stays, with the hosts it now names.
      if (state.clearMarked !== undefined) {
        writeFileAtomic(mark, `${JSON.stringify(state.clearMarked.slice(-MAX_OWED_CLEARS))}\n`)
        return
      }
      // The state written holds what the mark stood for, so a start after this one needs no mark.
      try {
        rmSync(mark, { force: true })
      } catch {
        // A mark left over only owes the clear once more, at every start; counts only, never a host.
        log?.(`[forget] the mark of a clear could not be deleted: ${String(Object.keys(state.handed).length)} hosts hold stamps and ${String(state.owedAll?.length ?? 0)} are owed the clear, which is owed again at each start`)
      }
    },
    note: ({ principal, space, keeping }) => {
      // A first stamp writes the file whole, so every later line has a first line to follow.
      if (!existsSync(path)) writeFileAtomic(path, `${whole({ handed: {}, owed: {} })}\n`)
      appendFileSync(path, `${JSON.stringify([principal, space, keeping ? 1 : 0])}\n`)
    }
  }
}
