// The call record's file: one small JSON file beside the connections' list, written whole or not at all and readable only by the person.
// What is read back is checked entry by entry by the ledger itself, so a file edited by hand or damaged can add nothing the ledger would not record.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import type { LedgerStorage } from './call-ledger.js'

const FILE_VERSION = 1

export function ledgerFile (path: string): LedgerStorage {
  return {
    load () {
      if (!existsSync(path)) return []
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, entries?: unknown }
      return parsed.version === FILE_VERSION && Array.isArray(parsed.entries) ? parsed.entries : []
    },
    save (entries) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileAtomic(path, JSON.stringify({ version: FILE_VERSION, entries }), 0o600)
    }
  }
}
