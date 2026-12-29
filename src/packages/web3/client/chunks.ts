// ERC-7617: a resource-request answer may carry `web3-next-chunk`, the address of the next piece of the body. The first answer's
// status and headers are the page's; every chunk after it adds its body and its own next header, nothing else.
//
// A body in chunks is read in slices by offset, as the host asks for it. The walk is the only way to learn where a chunk starts,
// so it is kept: each chunk's place and next address are remembered, a slice walks on only as far as it needs, and the bodies of
// the first chunk and of the last few are held for the slice that follows. A chunk that fell out of that is read again and must come back
// the same; `shed` lets go of every body and keeps the places, so a body that was let go of costs one read for each chunk a slice needs
// and not a walk from the start. The walk is bounded in count and bytes before each chunk is asked for, and ends on a loop. The body holds no
// way to read: every slice brings the request of the call it serves and the signal that ends the slice, so a chunk is asked for by the call that needs it.

import { keccak_256 } from '@noble/hashes/sha3.js'
import { concat, toHex } from './bytes.js'
import { Web3Error } from './errors.js'
import { LIMITS } from './limits.js'

export interface Piece {
  readonly body: Uint8Array
  /** The value of its next-chunk header, null when it has none or an empty one. */
  readonly next: string | null
  /** What identifies the request, so that a chunk pointing back at one already read is a loop. */
  readonly key: string
  /** The address the piece was read at, which a relative next-chunk header is resolved against. */
  readonly url: string
}

/** Reads the chunk `next` names, relative to the piece at `fromUrl`. */
export type RequestChunk = (next: string, fromUrl: string) => Promise<Piece>

/** What one slice reads with: how to ask for a chunk, how to ask for the first again, and the signal after which it asks for none. */
export interface ChunkReads {
  readonly request: RequestChunk
  /** Reads the first chunk again, which no chunk names. A body that is never shed needs none. */
  readonly first?: () => Promise<Piece>
  readonly signal?: AbortSignal
}

interface Entry {
  readonly start: number
  readonly length: number
  readonly key: string
  readonly url: string
  readonly next: string | null
  /** Of the body, so a chunk read again can be told from the one read first. */
  readonly digest: string
}

const stopIfAborted = (reads: ChunkReads): void => {
  if (reads.signal?.aborted === true) throw new Web3Error('aborted')
}

const digestOf = (body: Uint8Array): string => toHex(keccak_256(body).subarray(0, 16))

export interface ChunkLimits {
  readonly maxChunks: number
  readonly maxBytes: number
  readonly windowBytes: number
}

const DEFAULT_LIMITS: ChunkLimits = { maxChunks: LIMITS.chunks, maxBytes: LIMITS.chunkedBytes, windowBytes: LIMITS.windowBytes }

/** What the place of a chunk costs: its strings, two bytes a character, and the record around them. */
const placeCost = (entry: Entry): number => 2 * (entry.key.length + entry.url.length + (entry.next?.length ?? 0) + entry.digest.length) + LIMITS.positionBytes

export class ChunkedBody {
  private readonly entries: Entry[] = []
  private readonly seen = new Set<string>()
  private readonly window = new Map<number, Uint8Array>()
  private windowHeld = 0
  private placesHeld = 0
  private firstBody: Uint8Array | null
  private known = 0
  private tail: Promise<unknown> = Promise.resolve()

  constructor (first: Piece, private readonly limits: ChunkLimits = DEFAULT_LIMITS) {
    if (first.body.length > limits.maxBytes) throw new Web3Error('too-large', { what: 'total', limit: limits.maxBytes })
    this.firstBody = first.body
    this.push(first)
  }

  /** The bytes held now: the first chunk, the window, and the places of every chunk walked. */
  get held (): number {
    return (this.firstBody?.length ?? 0) + this.windowHeld + this.placesHeld
  }

  /** Lets go of every body held and keeps where each chunk starts, so that a slice reads the chunks it needs again and walks no further than it did. */
  shed (): void {
    this.firstBody = null
    this.window.clear()
    this.windowHeld = 0
  }

  /** Whether the last chunk read names no other. */
  get complete (): boolean {
    return this.entries[this.entries.length - 1]?.next === null
  }

  /** The bytes from `offset` up to `length` of them, walking on through the chunks only as far as that needs; `end` says they reach the end of the body. */
  slice (offset: number, length: number, reads: ChunkReads): Promise<{ bytes: Uint8Array, end: boolean }> {
    return this.exclusive(async () => {
      stopIfAborted(reads)
      const wanted = offset + length
      const fresh = new Map<number, Uint8Array>()
      while (!this.complete && this.known < wanted) {
        const index = this.entries.length
        const start = this.known
        const piece = await this.fetchNext(reads)
        if (start + piece.body.length > offset && start < wanted) fresh.set(index, piece.body)
      }
      const stop = Math.min(wanted, this.known)
      const parts: Uint8Array[] = []
      for (const [index, entry] of this.entries.entries()) {
        const last = entry.start + entry.length
        if (last <= offset || entry.start >= stop) continue
        const body = await this.bodyOf(index, fresh, reads)
        parts.push(body.subarray(Math.max(offset, entry.start) - entry.start, Math.min(stop, last) - entry.start))
      }
      const bytes = concat(...parts)
      return { bytes, end: this.complete && offset + bytes.length >= this.known }
    })
  }

  private exclusive<T> (work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work)
    this.tail = run.catch(() => undefined)
    return run
  }

  private push (piece: Piece): void {
    const index = this.entries.length
    const entry: Entry = { start: this.known, length: piece.body.length, key: piece.key, url: piece.url, next: piece.next, digest: digestOf(piece.body) }
    this.entries.push(entry)
    this.placesHeld += placeCost(entry)
    this.seen.add(piece.key)
    this.known += piece.body.length
    if (index > 0) this.keep(index, piece.body)
  }

  private keep (index: number, body: Uint8Array): void {
    this.window.set(index, body)
    this.windowHeld += body.length
    for (const [oldest, held] of this.window) {
      if (this.windowHeld <= this.limits.windowBytes || this.window.size <= 1) break
      this.window.delete(oldest)
      this.windowHeld -= held.length
    }
  }

  private async fetchNext (reads: ChunkReads): Promise<Piece> {
    const last = this.entries[this.entries.length - 1] as Entry
    const next = last.next as string
    if (this.entries.length >= this.limits.maxChunks) throw new Web3Error('too-large', { what: 'chunks', limit: this.limits.maxChunks })
    stopIfAborted(reads)
    const piece = await reads.request(next, last.url)
    if (this.seen.has(piece.key)) throw new Web3Error('bad-answer', { reason: 'chunk-loop', step: 'chunk', next: next.slice(0, 128) })
    if (this.known + piece.body.length > this.limits.maxBytes) throw new Web3Error('too-large', { what: 'total', limit: this.limits.maxBytes })
    this.push(piece)
    return piece
  }

  private async firstAgain (reads: ChunkReads): Promise<Piece> {
    if (reads.first === undefined) throw new Web3Error('bad-answer', { reason: 'chunk-lost', step: 'chunk', chunk: 0 })
    return await reads.first()
  }

  private async bodyOf (index: number, fresh: ReadonlyMap<number, Uint8Array>, reads: ChunkReads): Promise<Uint8Array> {
    const held = index === 0 ? this.firstBody : fresh.get(index) ?? this.window.get(index)
    if (held !== null && held !== undefined) return held
    const entry = this.entries[index] as Entry
    stopIfAborted(reads)
    const piece = index === 0 ? await this.firstAgain(reads) : await reads.request((this.entries[index - 1] as Entry).next as string, (this.entries[index - 1] as Entry).url)
    if (piece.key !== entry.key || piece.next !== entry.next || digestOf(piece.body) !== entry.digest) throw new Web3Error('bad-answer', { reason: 'chunk-changed', step: 'chunk', chunk: index })
    if (index === 0) this.firstBody = piece.body
    else this.keep(index, piece.body)
    return piece.body
  }
}
