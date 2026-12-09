// The folder a site hands over to be published, as the Swarm node's page holds it between the calls that bring it: one POSIX ustar archive sent in pieces (`uploadBegin`,
// `uploadChunk`), held in memory for each space and upload id and never on disk, then read once into the files it holds. The bounds are the ones every folder had before the
// archive came in pieces: how many files, folders and levels, how large a file, what a path may be. An id another space names is as unknown as one never begun.

import { pathProblem } from '../../../protocols/swarm-node/site-tar.js'
import type { TarFile } from '../../../protocols/swarm-node/site-tar.js'
import { NODE_UPLOAD_CAP_BYTES } from '../../../protocols/swarm-node/upload-plan.js'
import { MAX_FILE_BYTES, MAX_SCAN_DEPTH, MAX_SCAN_FILES, MAX_SCAN_FOLDERS } from '../../../main/publish-scan/limits.js'

/** The most a piece of the archive carries: the size a call's argument may be, as the standard's `uploadChunk` says. */
export const MAX_PIECE_BYTES = 983_040
/** Provisional: uploads one space holds open at once, uploads on the whole computer, bytes held together for all of them, and how long an upload may sit idle before it is dropped. */
export const MAX_OPEN_PER_SPACE = 2
export const MAX_OPEN_IN_ALL = 4
export const MAX_HELD_BYTES = 128 * 1024 * 1024
export const IDLE_MS = 120_000

const BLOCK = 512
const decoder = new TextDecoder('utf-8', { fatal: true })

/** Why an archive cannot be uploaded, in fixed words the caller turns into sentences. */
export type ArchiveWhy = 'not-an-archive' | 'path' | 'file-size' | 'count' | 'incomplete'
export type Archive = { readonly ok: true, readonly files: readonly TarFile[] } | { readonly ok: false, readonly why: ArchiveWhy }

/** What a refused archive is told, in words short enough for the one line an integration's refusal may carry. */
export const ARCHIVE_WORDS: Readonly<Record<ArchiveWhy, string>> = {
  'not-an-archive': 'The files are not one plain ustar archive of files and folders.',
  path: 'A file has a name an upload cannot hold, or two files share one.',
  'file-size': 'A file is larger than the 4 MB an upload takes.',
  count: 'The folder has more files, folders or levels than an upload takes.',
  incomplete: 'The archive ended before it was whole.'
}

const isZero = (block: Uint8Array): boolean => block.every((byte) => byte === 0)

function text (block: Uint8Array, from: number, to: number): string | undefined {
  let end = from
  while (end < to && block[end] !== 0) end++
  try {
    return decoder.decode(block.subarray(from, end))
  } catch {
    return undefined
  }
}

function octal (block: Uint8Array, from: number, to: number): number | undefined {
  const written = text(block, from, to)?.trim()
  if (written === undefined || !/^[0-7]+$/.test(written)) return undefined
  const value = Number.parseInt(written, 8)
  return Number.isSafeInteger(value) ? value : undefined
}

/** Whether the header's own checksum is the sum of its bytes with the checksum field read as spaces. */
function checksumHolds (block: Uint8Array): boolean {
  const written = octal(block, 148, 156)
  if (written === undefined) return false
  let sum = 0
  for (let at = 0; at < BLOCK; at++) sum += at >= 148 && at < 156 ? 0x20 : (block[at] as number)
  return sum === written
}

/** The files of a POSIX ustar archive: regular files and the folders that hold them, nothing else, inside the bounds every folder is held to. */
export function readArchive (bytes: Uint8Array): Archive {
  const files: TarFile[] = []
  const seen = new Set<string>()
  const folders = new Set<string>()
  let at = 0
  for (;;) {
    if (at + BLOCK > bytes.length) return { ok: false, why: 'incomplete' }
    const block = bytes.subarray(at, at + BLOCK)
    if (isZero(block)) {
      // The end of the archive: a zero block, then only zeros (the archive's padding).
      return bytes.subarray(at).every((byte) => byte === 0) ? { ok: true, files: [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0) } : { ok: false, why: 'not-an-archive' }
    }
    if (text(block, 257, 262) !== 'ustar' || !checksumHolds(block)) return { ok: false, why: 'not-an-archive' }
    const size = octal(block, 124, 136)
    const type = block[156] as number
    const name = text(block, 0, 100)
    const prefix = text(block, 345, 500)
    if (size === undefined || name === undefined || prefix === undefined) return { ok: false, why: 'not-an-archive' }
    const path = prefix === '' ? name : `${prefix}/${name}`
    at += BLOCK
    if (type === 0x35) {
      // A folder entry carries no bytes and no file of its own.
      if (size !== 0) return { ok: false, why: 'not-an-archive' }
      continue
    }
    if (type !== 0x30 && type !== 0) return { ok: false, why: 'not-an-archive' }
    if (size > MAX_FILE_BYTES) return { ok: false, why: 'file-size' }
    if (files.length >= MAX_SCAN_FILES) return { ok: false, why: 'count' }
    const padded = Math.ceil(size / BLOCK) * BLOCK
    if (at + padded > bytes.length) return { ok: false, why: 'incomplete' }
    if (pathProblem(path) !== undefined || seen.has(path)) return { ok: false, why: 'path' }
    seen.add(path)
    const parts = path.split('/')
    if (parts.length - 1 > MAX_SCAN_DEPTH) return { ok: false, why: 'count' }
    for (let each = 1; each < parts.length; each++) folders.add(parts.slice(0, each).join('/'))
    if (folders.size >= MAX_SCAN_FOLDERS) return { ok: false, why: 'count' }
    files.push({ path, bytes: bytes.slice(at, at + size) })
    at += padded
  }
}

interface Open {
  readonly total: number
  readonly pieces: Uint8Array[]
  received: number
  touched: number
}

export type Began = 'accepted' | 'duplicate' | 'limit'
export type Taken = { readonly ok: true, readonly bytes: Uint8Array } | { readonly ok: false, readonly why: 'unknown' | 'incomplete' }

export interface StagingOptions {
  readonly now: () => number
  readonly idleMs?: number
  readonly maxPerSpace?: number
  readonly maxInAll?: number
  readonly maxHeldBytes?: number
}

/** The uploads begun and not yet sent, by space and id, in memory. */
export class Staging {
  readonly #open = new Map<string, Open>()
  readonly #now: () => number
  readonly #idle: number
  readonly #perSpace: number
  readonly #inAll: number
  readonly #held: number

  constructor (options: StagingOptions) {
    this.#now = options.now
    this.#idle = options.idleMs ?? IDLE_MS
    this.#perSpace = options.maxPerSpace ?? MAX_OPEN_PER_SPACE
    this.#inAll = options.maxInAll ?? MAX_OPEN_IN_ALL
    this.#held = options.maxHeldBytes ?? MAX_HELD_BYTES
  }

  static key (space: string, id: string): string {
    return `${space}\n${id}`
  }

  /** Drops what has sat idle for too long. */
  sweep (): void {
    const now = this.#now()
    for (const [key, open] of this.#open) if (now - open.touched >= this.#idle) this.#open.delete(key)
  }

  /** Opens an upload of `total` bytes, within the bounds on how many are open and how much they declare together. */
  begin (space: string, id: string, total: number): Began {
    this.sweep()
    const key = Staging.key(space, id)
    if (this.#open.has(key)) return 'duplicate'
    if (total < 1 || total > NODE_UPLOAD_CAP_BYTES) return 'limit'
    const mine = [...this.#open.keys()].filter((each) => each.startsWith(`${space}\n`)).length
    const declared = [...this.#open.values()].reduce((sum, open) => sum + open.total, 0)
    if (mine >= this.#perSpace || this.#open.size >= this.#inAll || declared + total > this.#held) return 'limit'
    this.#open.set(key, { total, pieces: [], received: 0, touched: this.#now() })
    return 'accepted'
  }

  /** Adds the next piece of the archive. An upload that was never begun, or that a piece takes past what it declared, is gone. */
  add (space: string, id: string, piece: Uint8Array): { readonly ok: true, readonly received: number } | { readonly ok: false } {
    this.sweep()
    const key = Staging.key(space, id)
    const open = this.#open.get(key)
    if (open === undefined) return { ok: false }
    if (piece.length > MAX_PIECE_BYTES || open.received + piece.length > open.total) {
      this.#open.delete(key)
      return { ok: false }
    }
    open.pieces.push(piece)
    open.received += piece.length
    open.touched = this.#now()
    return { ok: true, received: open.received }
  }

  /** The whole archive of an upload, once every declared byte has come: it is taken out, so an id is sent once. A short archive stays open for the rest of its pieces. */
  take (space: string, id: string): Taken {
    this.sweep()
    const key = Staging.key(space, id)
    const open = this.#open.get(key)
    if (open === undefined) return { ok: false, why: 'unknown' }
    if (open.received !== open.total) return { ok: false, why: 'incomplete' }
    this.#open.delete(key)
    const bytes = new Uint8Array(open.total)
    let at = 0
    for (const piece of open.pieces) { bytes.set(piece, at); at += piece.length }
    return { ok: true, bytes }
  }

  /** Forgets every upload of the given spaces, or of all of them. */
  forget (spaces?: readonly string[]): void {
    for (const key of [...this.#open.keys()]) if (spaces === undefined || spaces.some((space) => key.startsWith(`${space}\n`))) this.#open.delete(key)
  }

  /** Bytes the open uploads hold now, for a test. */
  get size (): number {
    return [...this.#open.values()].reduce((sum, open) => sum + open.received, 0)
  }
}
