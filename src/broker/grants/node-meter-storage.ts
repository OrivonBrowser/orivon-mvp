// The node:fs-backed MeterStorage: `grants/<principalHash>/meter.json`, version 1, written whole and atomically, beside the
// principal's `codes.json` and under the same hash, so a principal's grants and what it has used of them live in one folder.

import { mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../adapters/atomic-write.js'
import { parsePrincipal } from '../policy/principal.js'
import type { Principal } from '../policy/principal.js'
import { originHash } from './origin-hash.js'
import { parseMeterRows } from './meter-storage.js'
import type { MeterRow, MeterStorage } from './meter-storage.js'

const FILE_VERSION = 1

interface MeterFile {
  readonly version: typeof FILE_VERSION
  readonly principal: Principal
  readonly rows: readonly MeterRow[]
}

/** Stored kinds only: an internal principal holds no grants and so uses no budget, and a string that is no principal names nobody. */
function isStorable (principal: Principal): boolean {
  const kind = parsePrincipal(principal)?.kind
  return kind === 'site' || kind === 'integration' || kind === 'extension'
}

function parseFile (text: string, principal: Principal): readonly MeterRow[] | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const file = parsed as Record<string, unknown>
  if (file.version !== FILE_VERSION || file.principal !== principal) return undefined
  return parseMeterRows(file.rows)
}

export function nodeMeterStorage (userDataPath: string): MeterStorage {
  const dirOf = (principal: Principal): string => join(userDataPath, 'grants', originHash(principal))
  const pathOf = (principal: Principal): string => join(dirOf(principal), 'meter.json')
  return {
    read: (principal) => {
      if (!isStorable(principal)) return undefined
      try {
        return parseFile(readFileSync(pathOf(principal), 'utf8'), principal)
      } catch {
        return undefined
      }
    },
    write: (principal, rows) => {
      if (!isStorable(principal)) throw new Error('only a site, an integration or an extension principal is stored')
      mkdirSync(dirOf(principal), { recursive: true })
      const file: MeterFile = { version: FILE_VERSION, principal, rows }
      writeFileAtomic(pathOf(principal), JSON.stringify(file))
    },
    delete: (principal) => {
      if (!isStorable(principal)) return
      try {
        unlinkSync(pathOf(principal))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    },
    listPrincipals: () => {
      let entries: string[]
      try {
        entries = readdirSync(join(userDataPath, 'grants'))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
      const principals: Principal[] = []
      for (const entry of entries) {
        let parsed: unknown
        try {
          parsed = JSON.parse(readFileSync(join(userDataPath, 'grants', entry, 'meter.json'), 'utf8'))
        } catch {
          continue
        }
        const principal = (parsed as { principal?: unknown } | null)?.principal
        // The name in the file is believed only if it hashes to the directory it was found in.
        if (typeof principal !== 'string' || !isStorable(principal) || originHash(principal) !== entry) continue
        principals.push(principal)
      }
      return principals
    }
  }
}

/**
 * The broker's meter storage: the files under `userDataPath`, or in a private window a copy of what the integrations and extensions the
 * person allowed there have used, read and never written, with what the window counts kept in memory over it. A site's use is not
 * read from the files, as nothing else about a site is in a private window.
 */
export function meterStorageFor (userDataPath: string, privateSession: boolean): MeterStorage {
  const stored = nodeMeterStorage(userDataPath)
  if (!privateSession) return stored
  const isCopied = (principal: Principal): boolean => {
    const kind = parsePrincipal(principal)?.kind
    return kind === 'integration' || kind === 'extension'
  }
  const changed = new Map<Principal, readonly MeterRow[] | null>()
  return {
    read: (principal) => {
      if (changed.has(principal)) return changed.get(principal) ?? undefined
      return isCopied(principal) ? stored.read(principal) : undefined
    },
    write: (principal, rows) => { changed.set(principal, rows) },
    delete: (principal) => { changed.set(principal, null) },
    listPrincipals: () => {
      const copied = stored.listPrincipals().filter((principal) => isCopied(principal) && !changed.has(principal))
      return [...copied, ...[...changed].filter(([, rows]) => rows !== null).map(([principal]) => principal)]
    }
  }
}
