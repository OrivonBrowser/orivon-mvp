// The names sites keep put again (`IPFS_0_3.namePut` with `every`), saved in the profile so that a start finds them: the key scope of each site, the name, the signed record and the
// seconds between puts. It is read by the rules of `publishing-record.ts`: a file this build cannot read is copied aside and read as no names, one in a version it does not know
// is never written over. The file is the host's to fill (it says what it holds whenever that changes); this only keeps it, and counts what the hold of the node asks about.

import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { HeldName } from '../../protocols/verifier-host/keep-protocol.js'
import { BOM, setAside } from './publishing-record.js'

export const KEPT_NAMES_FILE = 'ipfs-kept-names.json'
/** 256 records of 10 KiB in base64 and their sites: a file past this is not one this build wrote. */
const MAX_BYTES = 8 * 1024 * 1024
const VERSION = 1

export interface KeptNamesRecord {
  /** What was saved; `blocked`: a file this build cannot use is there and nothing is written over it. */
  read: () => { readonly held: readonly HeldName[], readonly blocked: boolean }
  /** Saves `held`; false when it was not kept: the file is blocked or the folder cannot be written. */
  write: (held: readonly HeldName[]) => boolean
}

function entryOf (value: unknown): HeldName | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { site, name, record, every } = value as Record<string, unknown>
  return typeof site === 'string' && typeof name === 'string' && typeof record === 'string' && typeof every === 'number' && Number.isSafeInteger(every) ? { site, name, record, every } : undefined
}

interface State {
  held: readonly HeldName[]
  blocked: boolean
  /** The members of the file this build does not know, carried into the next write. */
  readonly rest: Readonly<Record<string, unknown>>
}

function load (path: string): State {
  let bytes: Buffer
  try {
    if (statSync(path).size > MAX_BYTES) return { held: [], blocked: true, rest: {} }
    bytes = readFileSync(path)
  } catch (error) {
    const code = (error as { code?: unknown }).code
    return { held: [], blocked: !(code === 'ENOENT' || code === 'ENOTDIR'), rest: {} }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse((bytes.subarray(0, 3).equals(BOM) ? bytes.subarray(3) : bytes).toString('utf8'))
  } catch {
    return { held: [], blocked: !setAside(path, bytes), rest: {} }
  }
  if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
    const { version, held, ...rest } = parsed as Record<string, unknown>
    if (version === VERSION && Array.isArray(held)) {
      const entries = held.map(entryOf)
      if (entries.every((entry) => entry !== undefined)) return { held: entries as HeldName[], blocked: false, rest }
    }
  }
  setAside(path, bytes)
  return { held: [], blocked: true, rest: {} }
}

/** The record in `folder` (the profile). Read once, on first use. */
export function keptNamesRecordIn (folder: string): KeptNamesRecord {
  const path = join(folder, KEPT_NAMES_FILE)
  let state: State | undefined
  const current = (): State => { state ??= load(path); return state }
  return {
    read: () => ({ held: current().held, blocked: current().blocked }),
    write: (held) => {
      const now = current()
      if (now.blocked) return false
      if (JSON.stringify(now.held) === JSON.stringify(held)) return true
      try {
        mkdirSync(folder, { recursive: true })
        writeFileAtomic(path, JSON.stringify({ ...now.rest, version: VERSION, held }), 0o600)
        now.held = held
        return true
      } catch {
        return false
      }
    }
  }
}
