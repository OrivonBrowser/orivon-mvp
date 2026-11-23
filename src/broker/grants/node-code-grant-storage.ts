// The node:fs-backed CodeGrantStorage: `grants/<principalHash>/codes.json`, version 1, written
// whole and atomically. A site's file sits beside its `grants.json`; an integration and an
// extension have a directory of their own. The `chosenBudgets` mark says that every daily budget in
// the file is a figure the person chose (`withoutUnchosenBudgets` reads a file without it).

import { mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../adapters/atomic-write.js'
import { parsePrincipal } from '../policy/principal.js'
import type { Principal } from '../policy/principal.js'
import { originHash } from './origin-hash.js'
import { parsePersistedCodeGrants, withoutUnchosenBudgets } from './code-grant-storage.js'
import type { CodeGrantStorage, PersistedCodeGrant } from './code-grant-storage.js'

const FILE_VERSION = 1

interface CodesFile {
  readonly version: typeof FILE_VERSION
  readonly principal: Principal
  readonly chosenBudgets: true
  readonly grants: readonly PersistedCodeGrant[]
}

/** Stored kinds only: an internal principal holds no grants, and a string that is no principal names nothing. */
function isStorable (principal: Principal): boolean {
  const kind = parsePrincipal(principal)?.kind
  return kind === 'site' || kind === 'integration' || kind === 'extension'
}

function parseFile (text: string, principal: Principal): readonly PersistedCodeGrant[] | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const file = parsed as Record<string, unknown>
  if (file.version !== FILE_VERSION || file.principal !== principal) return undefined
  const rows = parsePersistedCodeGrants(file.grants)
  return rows === undefined || file.chosenBudgets === true ? rows : withoutUnchosenBudgets(principal, rows)
}

/**
 * The broker's code-grant storage: the files under `userDataPath`, or in a private window the copies of the integrations
 * the person allowed there, read and never written (`privateCodeGrantStorage`).
 */
export function codeGrantStorageFor (userDataPath: string, privateSession: boolean): CodeGrantStorage {
  return privateSession ? privateCodeGrantStorage(userDataPath) : nodeCodeGrantStorage(userDataPath)
}

/**
 * A private window's storage. Its folder holds the code grants of the integrations and extensions the person allowed in private
 * windows, copied when it was made, and only theirs are read from it: a site's are not, as nothing else about a site is in a
 * private window. A write or a delete is kept in memory, over the copy, and never reaches the disk, so the copy it
 * was given is the only trace and ends with the window.
 */
export function privateCodeGrantStorage (userDataPath: string): CodeGrantStorage {
  const stored = nodeCodeGrantStorage(userDataPath)
  const isCopied = (principal: Principal): boolean => {
    const kind = parsePrincipal(principal)?.kind
    return kind === 'integration' || kind === 'extension'
  }
  /** What this window changed: the rows a principal holds now, or null for none. */
  const changed = new Map<Principal, readonly PersistedCodeGrant[] | null>()
  return {
    read: (principal) => {
      if (changed.has(principal)) return changed.get(principal) ?? undefined
      return isCopied(principal) ? stored.read(principal) : undefined
    },
    write: (principal, grants) => { changed.set(principal, grants) },
    delete: (principal) => { changed.set(principal, null) },
    listPrincipals: () => {
      const copied = stored.listPrincipals().filter((principal) => isCopied(principal) && !changed.has(principal))
      return [...copied, ...[...changed].filter(([, rows]) => rows !== null).map(([principal]) => principal)]
    }
  }
}

export function nodeCodeGrantStorage (userDataPath: string): CodeGrantStorage {
  const dirOf = (principal: Principal): string => join(userDataPath, 'grants', originHash(principal))
  const pathOf = (principal: Principal): string => join(dirOf(principal), 'codes.json')
  return {
    read: (principal) => {
      if (!isStorable(principal)) return undefined
      try {
        return parseFile(readFileSync(pathOf(principal), 'utf8'), principal)
      } catch {
        return undefined
      }
    },
    write: (principal, grants) => {
      if (!isStorable(principal)) throw new Error('only a site, an integration or an extension principal is stored')
      mkdirSync(dirOf(principal), { recursive: true })
      const file: CodesFile = { version: FILE_VERSION, principal, chosenBudgets: true, grants }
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
          parsed = JSON.parse(readFileSync(join(userDataPath, 'grants', entry, 'codes.json'), 'utf8'))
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
