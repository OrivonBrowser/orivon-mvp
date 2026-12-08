// The one small record the browser keeps about the IPFS node and what it publishes: whether the node held something the last time it was asked.
// It never acts: at the next start it only says "start the node so it can find out", and the node's own answer decides whether to go on holding
// it. A file this build cannot read is copied aside and read as "not held"; one in a shape or version it does not know is never written over.

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'

export const PUBLISHING_RECORD_FILE = 'ipfs-publishing.json'
/** The file is a version and one boolean; a file past this is not one this build wrote. */
const MAX_BYTES = 4096
const VERSION = 1
/** How many copies of unreadable files are kept beside the record before the next one is refused. */
const MAX_COPIES = 8
export const BOM = Buffer.from([0xef, 0xbb, 0xbf])

export interface PublishingRecord {
  /** What was recorded, `held: false` when nothing was or the file cannot be read. `blocked`: a file this build cannot use is there and nothing is written over it. */
  read: () => { readonly held: boolean, readonly blocked: boolean }
  /** Records `held`; false when it was not kept: the file is blocked or the folder cannot be written. */
  write: (held: boolean) => boolean
}

interface State {
  held: boolean
  blocked: boolean
  /** The members of the file this build does not know, carried into the next write. */
  readonly rest: Readonly<Record<string, unknown>>
}

const EMPTY: State = { held: false, blocked: false, rest: {} }

/** Copies `bytes` to a file beside the record that names them, once: a copy that is already there with the same bytes is the copy. True when they are kept. */
export function setAside (path: string, bytes: Buffer): boolean {
  for (let index = 0; index < MAX_COPIES; index++) {
    const copy = index === 0 ? `${path}.unreadable` : `${path}.unreadable.${String(index)}`
    try {
      if (existsSync(copy)) {
        if (readFileSync(copy).equals(bytes)) return true
        continue
      }
      copyFileSync(path, copy)
      return readFileSync(copy).equals(bytes)
    } catch {
      return false
    }
  }
  return false
}

function shapeOf (value: unknown): State | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { version, held, ...rest } = value as Record<string, unknown>
  return version === VERSION && typeof held === 'boolean' ? { held, blocked: false, rest } : undefined
}

function load (path: string): State {
  let bytes: Buffer
  try {
    if (statSync(path).size > MAX_BYTES) return { ...EMPTY, blocked: true }
    bytes = readFileSync(path)
  } catch (error) {
    const code = (error as { code?: unknown }).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? { ...EMPTY } : { ...EMPTY, blocked: true }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse((bytes.subarray(0, 3).equals(BOM) ? bytes.subarray(3) : bytes).toString('utf8'))
  } catch {
    // Not JSON at all: nothing in it can be carried, so once its copy is kept the record starts over.
    return { ...EMPTY, blocked: !setAside(path, bytes) }
  }
  const known = shapeOf(parsed)
  if (known !== undefined) return known
  // JSON this build does not understand may be a later version's: copied, and left exactly as it is.
  setAside(path, bytes)
  return { ...EMPTY, blocked: true }
}

/** The record in `folder` (the profile). Read once, on first use. */
export function publishingRecordIn (folder: string): PublishingRecord {
  const path = join(folder, PUBLISHING_RECORD_FILE)
  let state: State | undefined
  const current = (): State => { state ??= load(path); return state }
  return {
    read: () => ({ held: current().held, blocked: current().blocked }),
    write: (held) => {
      const now = current()
      if (now.blocked) return false
      if (now.held === held) return true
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
