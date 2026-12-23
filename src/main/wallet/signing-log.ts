// The record that a key was used: when, by whom, for what, and with which outcome, in <userData>/wallet/signing-log.jsonl.
// A line is built field by field from what is handed in, so a payload, an entropy or a text that rides along is not kept.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { drawnLine } from '../../standards/decoders/hidden-characters.js'
import { MAX_QUALIFIED_NAME, providerLine } from '../../trust/provider-name.js'
import { SIGNING_OUTCOMES } from '../../wallet/signing-log-entry.js'
import type { SigningLogEntry } from '../../wallet/signing-log-entry.js'

export const SIGNING_LOG_FILE = 'signing-log.jsonl'
export const MAX_LOG_LINES = 10_000
/** The file may pass `maxLines` by this many before it is cut back, so a rewrite is not made for every signature. */
export const ROTATE_EVERY = 100

const WORD = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/
const PRINTABLE = /^[!-~]+$/
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const MAX_HEADLINE = 200
const MAX_NAME = 256
const MAX_PATH = 256
const DIRECTIONS: readonly string[] = ['encrypt', 'decrypt']

export interface SigningLogOptions {
  /** `<userData>/wallet`. Left out, the log is kept in memory and nothing is written: a private runtime. */
  readonly dir?: string
  readonly maxLines?: number
  readonly rotateEvery?: number
  readonly log?: (message: string) => void
}

const NEWLINE = Buffer.from('\n')

/** The lines of a file as bytes, without the empty ones. */
function linesOfBytes (bytes: Buffer): Buffer[] {
  const lines: Buffer[] = []
  for (let from = 0; from < bytes.length;) {
    const found = bytes.indexOf(0x0a, from)
    const end = found < 0 ? bytes.length : found
    if (end > from) lines.push(bytes.subarray(from, end))
    from = end + 1
  }
  return lines
}

const text = (value: unknown, limit: number): value is string => typeof value === 'string' && value !== '' && value.length <= limit && !HIDDEN.test(value)

/** The line this entry becomes, or the name of the field that made it unfit. */
function cleaned (entry: SigningLogEntry): SigningLogEntry | string {
  if (typeof entry.at !== 'number' || !Number.isFinite(entry.at) || entry.at < 0) return 'at'
  if (!text(entry.principal, 512)) return 'principal'
  if (!text(entry.accountEntryId, MAX_NAME)) return 'accountEntryId'
  if (!text(entry.accountId, 64)) return 'accountId'
  if (entry.kind !== 'sign' && entry.kind !== 'cipher') return 'kind'
  if (typeof entry.operation !== 'string' || (entry.kind === 'cipher' ? !DIRECTIONS.includes(entry.operation) : !/^[a-z0-9][a-z0-9-]{0,63}$/.test(entry.operation))) return 'operation'
  if (typeof entry.scheme !== 'string' || !WORD.test(entry.scheme)) return 'scheme'
  if (typeof entry.path !== 'string' || entry.path.length > MAX_PATH || !PRINTABLE.test(entry.path)) return 'path'
  if (!(SIGNING_OUTCOMES as readonly string[]).includes(entry.outcome)) return 'outcome'
  const headline = entry.kind === 'sign' && typeof entry.headline === 'string' ? drawnLine(entry.headline, MAX_HEADLINE) : ''
  const readBy = headline !== '' && typeof entry.readBy === 'string' ? providerLine(entry.readBy, MAX_QUALIFIED_NAME) : ''
  return {
    at: entry.at, principal: entry.principal, accountEntryId: entry.accountEntryId, accountId: entry.accountId, kind: entry.kind,
    operation: entry.operation, scheme: entry.scheme, path: entry.path, outcome: entry.outcome, ...(headline === '' ? {} : { headline }), ...(readBy === '' ? {} : { readBy })
  }
}

function parsed (line: string): SigningLogEntry | undefined {
  try {
    const value: unknown = JSON.parse(line)
    if (typeof value !== 'object' || value === null) return undefined
    const result = cleaned(value as SigningLogEntry)
    return typeof result === 'string' ? undefined : result
  } catch {
    return undefined
  }
}

/** One page of the log: lines newest first, each with its place from the oldest. */
export interface LogPage {
  readonly entries: ReadonlyArray<{ readonly seq: number, readonly entry: SigningLogEntry }>
  readonly more: boolean
}

export class SigningLog {
  readonly #path: string | undefined
  readonly #dir: string | undefined
  readonly #max: number
  readonly #slack: number
  readonly #memory: SigningLogEntry[] = []
  readonly #warn: (message: string) => void
  readonly #listeners = new Set<() => void>()
  #count: number | undefined
  #needsNewline = false
  /** Lines dropped from the front of the log, so a line keeps its `seq` while older ones are cut away. */
  #cut = 0

  constructor (options: SigningLogOptions) {
    this.#dir = options.dir
    this.#path = options.dir === undefined ? undefined : join(options.dir, SIGNING_LOG_FILE)
    this.#max = options.maxLines ?? MAX_LOG_LINES
    this.#slack = options.rotateEvery ?? ROTATE_EVERY
    this.#warn = options.log ?? ((message) => { console.warn(message) })
  }

  /** Whether lines reach a file. */
  get persisted (): boolean {
    return this.#path !== undefined
  }

  /** Calls `listener` after each line kept. Returns the way to stop. */
  onChange (listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  /** Keeps a line for `entry`; false when it is not a line this log keeps, or the file refused it. */
  append (entry: SigningLogEntry): boolean {
    const kept = this.#keep(entry)
    if (kept) for (const listener of this.#listeners) listener()
    return kept
  }

  #keep (entry: SigningLogEntry): boolean {
    const line = cleaned(entry)
    if (typeof line === 'string') {
      this.#warn(`[wallet] a signing-log line was refused: ${line} is not fit to keep`)
      return false
    }
    if (this.#path === undefined || this.#dir === undefined) {
      this.#memory.push(line)
      if (this.#memory.length > this.#max) {
        const dropped = this.#memory.length - this.#max
        this.#memory.splice(0, dropped)
        this.#cut += dropped
      }
      return true
    }
    try {
      this.#open(this.#path, this.#dir)
      appendFileSync(this.#path, `${this.#needsNewline ? '\n' : ''}${JSON.stringify(line)}\n`, { mode: 0o600 })
      this.#needsNewline = false
      this.#count = (this.#count ?? 0) + 1
    } catch (error) {
      this.#warn(`[wallet] a signing-log line could not be written: ${String(error)}`)
      return false
    }
    if ((this.#count ?? 0) >= this.#max + this.#slack) this.#rotate(this.#path)
    return true
  }

  /** The newest lines first, at most `limit`. A line that cannot be read is skipped. */
  recent (limit = this.#max): readonly SigningLogEntry[] {
    if (this.#path === undefined) return this.#memory.slice(-limit).reverse()
    return this.#lines(this.#path).flatMap((line) => parsed(line) ?? []).slice(-limit).reverse()
  }

  /**
   * At most `limit` lines older than `before`, newest first. A line is numbered by its place from the oldest line ever kept (`seq`),
   * so a page read while newer lines arrive, or the file is cut back, still continues from where the last one ended. `principal` keeps only that caller's lines, and `more`
   * says whether an older one is left.
   */
  page (options: { readonly before?: number, readonly limit: number, readonly principal?: string }): LogPage {
    const all = this.#everything()
    const entries: Array<{ readonly seq: number, readonly entry: SigningLogEntry }> = []
    let more = false
    for (let place = Math.min((options.before ?? this.#cut + all.length) - this.#cut, all.length) - 1; place >= 0; place -= 1) {
      const entry = all[place]
      if (entry === undefined || (options.principal !== undefined && entry.principal !== options.principal)) continue
      if (entries.length === options.limit) { more = true; break }
      entries.push({ seq: this.#cut + place, entry })
    }
    return { entries, more }
  }

  /** The callers that have a line, newest first, at most `limit`. */
  principals (limit: number): readonly string[] {
    const seen = new Set<string>()
    const all = this.#everything()
    for (let at = all.length - 1; at >= 0 && seen.size < limit; at -= 1) seen.add((all[at] as SigningLogEntry).principal)
    return [...seen]
  }

  #everything (): readonly SigningLogEntry[] {
    return this.#path === undefined ? this.#memory : this.#lines(this.#path).flatMap((line) => parsed(line) ?? [])
  }

  /** Makes the folder and learns what the file already holds, once. */
  #open (path: string, dir: string): void {
    if (this.#count !== undefined) return
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    let existing = ''
    try {
      existing = readFileSync(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (existing === '') writeFileSync(path, '', { mode: 0o600, flag: 'a' })
    this.#count = existing.split('\n').filter((line) => line !== '').length
    this.#needsNewline = existing !== '' && !existing.endsWith('\n')
  }

  #lines (path: string): string[] {
    try {
      return readFileSync(path, 'utf8').split('\n').filter((line) => line !== '')
    } catch {
      return []
    }
  }

  /**
   * Writes the newest `maxLines` lines over the file whole or not at all: a failure leaves the old file, and the next line tries again. The lines are
   * handled as bytes, so one this build cannot read (another outcome, keys it does not know, a byte that is no text) is written as it was found.
   */
  #rotate (path: string): void {
    try {
      const all = linesOfBytes(readFileSync(path))
      const kept = all.slice(-this.#max)
      writeFileAtomic(path, Buffer.concat(kept.flatMap((line) => [line, NEWLINE])), 0o600)
      // `seq` counts the lines `page` can read, so only those that parse count as dropped.
      this.#cut += all.slice(0, all.length - kept.length).filter((line) => parsed(line.toString('utf8')) !== undefined).length
      this.#count = kept.length
    } catch (error) {
      this.#warn(`[wallet] the signing log could not be cut back and is left as it is: ${String(error)}`)
    }
  }
}
