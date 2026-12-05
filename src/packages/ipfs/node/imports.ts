// The imports of folders (`IPFS_0_2`'s importBegin, importChunk, importEnd) that sites have open with Orivon's own IPFS node: each held under
// the caller that began it and under the id that caller gave it, so an id another caller names is as unknown as one never opened. The
// bounds are here (open imports, bytes they hold, idle time), and so is what the report says of them: sizes and reasons, never an id,
// a content id or a path.

import { MAX_IMPORT_BYTES } from '../../../protocols/verifier-host/keep-protocol.js'

/** The most one chunk carries: a chunk and its id stay within what one call may carry (`USE_LIMITS.callPayloadBytes`). */
export const IMPORT_CHUNK_BYTES = 960 * 1024
export const MAX_OPEN_PER_CALLER = 2
export const MAX_OPEN_IMPORTS = 8
/** What every open import may hold together, declared sizes counted: the host keeps a CAR in memory until the node has it. */
export const MAX_OPEN_IMPORT_BYTES = 3 * MAX_IMPORT_BYTES
/** An import nothing was sent to for this long is dropped. */
export const IMPORT_IDLE_MS = 120_000
const IMPORT_ID = /^[A-Za-z0-9_-]{1,64}$/

interface OpenImport {
  readonly declared: number
  /** Allocated with the first chunk, so an import that only began holds no memory. */
  buffer: Uint8Array | undefined
  received: number
  chunks: number
  /** Taken for the node: no more chunks, and its place stays held until `close`. */
  ending: boolean
  idle: ReturnType<typeof setTimeout> | undefined
}

/** What `close` records of an import that ended, for the report. */
export type ImportOutcome =
  | { readonly kept: { readonly bytes: number, readonly blocks: number } }
  | { readonly refused: string }

export interface ImportBookOptions {
  /** Where a line for the report goes. */
  readonly log: (line: string) => void
  /**
   * The error a refused step throws: the page's `refusal` for a call that cannot be taken (`invalid`), `limit` for a bound a site holds for itself, and `unavailable` for a bound every
   * site shares, whose `reason` is empty: a site that is told it reached a computer-wide bound learns that others hold imports open.
   */
  readonly error: (code: 'invalid' | 'limit' | 'unavailable', reason: string) => Error
  readonly idleMs?: number
}

export class ImportBook {
  readonly #open = new Map<string, OpenImport>()
  readonly #log: (line: string) => void
  readonly #idleMs: number
  readonly #error: ImportBookOptions['error']
  #begun = 0
  #finished = 0
  #dropped = 0
  #refused = 0

  constructor (options: ImportBookOptions) {
    this.#log = options.log
    this.#idleMs = options.idleMs ?? IMPORT_IDLE_MS
    this.#error = options.error
  }

  /** How many imports began, finished, were dropped for idleness and were refused, since this book was made. */
  get counts (): { readonly begun: number, readonly finished: number, readonly dropped: number, readonly refused: number, readonly open: number } {
    return { begun: this.#begun, finished: this.#finished, dropped: this.#dropped, refused: this.#refused, open: this.#open.size }
  }

  /** Opens an import of `declared` bytes for `caller` under `id`; throws `invalid` for an id that is no good or already open, `limit` for one more than the caller may hold, and `unavailable` for one more than the computer holds for every site together. */
  begin (caller: string, id: string, declared: number): void {
    const refuse = (code: 'invalid' | 'limit' | 'unavailable', reason: string): never => {
      this.#refused += 1
      this.#log(`[ipfs-import] refused at the start: ${reason} (${String(declared)} bytes declared)`)
      throw this.#error(code, code === 'unavailable' ? '' : reason)
    }
    if (!IMPORT_ID.test(id)) return refuse('invalid', 'the id is not 1 to 64 letters, digits, hyphens or underscores')
    if (!Number.isSafeInteger(declared) || declared < 1 || declared > MAX_IMPORT_BYTES) return refuse('invalid', 'the size is not between 1 byte and the most an import takes')
    if (this.#open.has(keyOf(caller, id))) return refuse('invalid', 'an import with that id is open')
    const own = [...this.#open.keys()].filter((key) => key.startsWith(`${caller}\n`)).length
    if (own >= MAX_OPEN_PER_CALLER) return refuse('limit', `a site holds at most ${String(MAX_OPEN_PER_CALLER)} imports open`)
    if (this.#open.size >= MAX_OPEN_IMPORTS) return refuse('unavailable', 'too many imports are open on this computer')
    if (this.#heldBytes() + declared > MAX_OPEN_IMPORT_BYTES) return refuse('unavailable', 'the open imports already hold the most this computer keeps for them')
    const entry: OpenImport = { declared, buffer: undefined, received: 0, chunks: 0, ending: false, idle: undefined }
    this.#open.set(keyOf(caller, id), entry)
    this.#watch(keyOf(caller, id), entry)
    this.#begun += 1
    this.#log(`[ipfs-import] begun: ${String(declared)} bytes declared, ${String(this.#open.size)} open`)
  }

  /** Adds the next part of the CAR and answers the bytes received so far. A chunk that would pass the declared size, or an empty one, ends the import; a chunk of an import `caller` has not opened is `invalid`. */
  chunk (caller: string, id: string, bytes: Uint8Array): number {
    const entry = this.#entry(caller, id)
    if (entry.ending) throw this.#error('invalid', 'the import is finishing')
    if (bytes.length === 0 || bytes.length > IMPORT_CHUNK_BYTES) return this.#end(caller, id, 'invalid', 'a chunk is empty or over the size a chunk may have')
    if (entry.received + bytes.length > entry.declared) return this.#end(caller, id, 'limit', 'a chunk passes the declared size')
    entry.buffer ??= new Uint8Array(entry.declared)
    entry.buffer.set(bytes, entry.received)
    entry.received += bytes.length
    entry.chunks += 1
    this.#watch(keyOf(caller, id), entry)
    return entry.received
  }

  /** The CAR, once every declared byte has arrived; the import then holds its place until `close`. An import short of its bytes ends `invalid`. */
  end (caller: string, id: string): Uint8Array {
    const entry = this.#entry(caller, id)
    if (entry.ending) throw this.#error('invalid', 'the import is finishing')
    if (entry.received !== entry.declared || entry.buffer === undefined) return this.#end(caller, id, 'invalid', `${String(entry.received)} of ${String(entry.declared)} declared bytes arrived`)
    entry.ending = true
    clearTimeout(entry.idle)
    return entry.buffer
  }

  /** Records how an import taken with `end` ended, and lets its place go. */
  close (caller: string, id: string, outcome: ImportOutcome): void {
    const entry = this.#open.get(keyOf(caller, id))
    if (entry === undefined) return
    this.#forget(caller, id, entry)
    if ('kept' in outcome) {
      this.#finished += 1
      this.#log(`[ipfs-import] finished: ${String(entry.declared)} bytes in ${String(entry.chunks)} chunks, kept ${String(outcome.kept.bytes)} bytes in ${String(outcome.kept.blocks)} blocks`)
    } else {
      this.#refused += 1
      this.#log(`[ipfs-import] refused: ${outcome.refused} (${String(entry.received)} of ${String(entry.declared)} bytes received)`)
    }
  }

  /** Drops every open import, as when the browser quits. */
  dispose (): void {
    for (const entry of this.#open.values()) clearTimeout(entry.idle)
    this.#open.clear()
  }

  #entry (caller: string, id: string): OpenImport {
    const entry = this.#open.get(keyOf(caller, id))
    if (entry === undefined) throw this.#error('invalid', 'no such import')
    return entry
  }

  #heldBytes (): number {
    let held = 0
    for (const entry of this.#open.values()) held += entry.declared
    return held
  }

  #end (caller: string, id: string, code: 'invalid' | 'limit', reason: string): never {
    this.close(caller, id, { refused: reason })
    throw this.#error(code, reason)
  }

  #forget (caller: string, id: string, entry: OpenImport): void {
    clearTimeout(entry.idle)
    entry.buffer = undefined
    this.#open.delete(keyOf(caller, id))
  }

  /** Starts, or starts again, the wait after which an import nothing is sent to is dropped. */
  #watch (key: string, entry: OpenImport): void {
    clearTimeout(entry.idle)
    entry.idle = setTimeout(() => {
      if (this.#open.get(key) !== entry) return
      this.#open.delete(key)
      entry.buffer = undefined
      this.#dropped += 1
      this.#log(`[ipfs-import] dropped: idle for ${String(this.#idleMs / 1000)} s with ${String(entry.received)} of ${String(entry.declared)} bytes received`)
    }, this.#idleMs)
    entry.idle.unref?.()
  }
}

/** A caller's own id: a principal never holds a newline. */
function keyOf (caller: string, id: string): string {
  return `${caller}\n${id}`
}
