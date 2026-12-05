// The file a forget sender writes down what it would lose when the browser quits (`forget-sender.ts`): for each integration, the stamps of the spaces it was handed and the ones it still has to be told are
// retired. The stamps are the salted hashes the integrations see, so the file names no site; clearing cached data retires every one of them and empties it. A file that cannot be read holds nothing, and
// one that cannot be written leaves the sender as it was. No Electron.
import { readFileSync } from 'node:fs'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { MAX_HANDED, MAX_LEDGER_PRINCIPALS, MAX_OWED } from './forget-sender.js'
import type { ForgetLedger, LedgerState } from './forget-sender.js'

const VERSION = 1
/** The longest principal a record may name: the one the host admits (`code-partitions.ts`). */
const MAX_PRINCIPAL = 200
/** A space as the browser stamps it (`verifierCodePartition`): the base64url of a SHA-256. Anything else in the file is not one, and is left out. */
const STAMP = /^[A-Za-z0-9_-]{43}$/

function recordsOf (value: unknown, limit: number): Record<string, string[]> {
  const records: Record<string, string[]> = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return records
  for (const [principal, spaces] of Object.entries(value)) {
    if (Object.keys(records).length >= MAX_LEDGER_PRINCIPALS) break
    if (principal.length === 0 || principal.length > MAX_PRINCIPAL || !Array.isArray(spaces)) continue
    records[principal] = (spaces as unknown[]).filter((space): space is string => typeof space === 'string' && STAMP.test(space)).slice(-limit)
  }
  return records
}

/** The ledger kept in the file at `path`. */
export function fileLedger (path: string): ForgetLedger {
  return {
    load: (): LedgerState => {
      try {
        const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
        if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== VERSION) return { handed: {}, owed: {} }
        const { handed, owed } = parsed as { handed?: unknown, owed?: unknown }
        return { handed: recordsOf(handed, MAX_HANDED), owed: recordsOf(owed, MAX_OWED) }
      } catch {
        return { handed: {}, owed: {} }
      }
    },
    save: (state) => { writeFileAtomic(path, JSON.stringify({ version: VERSION, handed: state.handed, owed: state.owed })) }
  }
}
