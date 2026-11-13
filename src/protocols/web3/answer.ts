// What one read of a path and query comes to: the status and headers the host serves, how many bytes there are when that is known
// (a body in chunks has no length until its last chunk), and slices of the body by offset. A mount keeps the answer so that the
// next slice asks the chain for nothing it already has, and an answer in chunks can let go of its bytes and keep where its chunks start.

import type { Web3Chain } from './chain.js'
import { ChunkedBody, type Piece, type RequestChunk } from './chunks.js'
import type { Header } from './headers.js'

/** What a slice is read with: the chain of the call that asked for it, and the signal that ends the slice. The answer keeps neither. */
export interface SliceCall {
  readonly chain: Web3Chain
  readonly signal: AbortSignal
}

export interface Answer {
  readonly status: number
  readonly headers: readonly Header[]
  /** The whole body's length, or null when it is not known before the last chunk. */
  readonly size: number | null
  /** The bytes this answer holds now: they change as a body in chunks is read on, and when it lets go. */
  readonly held: number
  /** Lets go of the bytes that can be read again and keeps the places of the chunks. Absent: the answer holds nothing it can read again. */
  readonly shed?: () => void
  slice: (offset: number, length: number, call: SliceCall) => Promise<{ bytes: Uint8Array, end: boolean }>
}

/** A body read in one call: the whole of it is held and any slice is a view of it, copied. */
export function wholeAnswer (status: number, headers: readonly Header[], body: Uint8Array): Answer {
  return {
    status,
    headers,
    size: body.length,
    held: body.length,
    slice: (offset, length) => Promise.resolve({ bytes: body.slice(Math.min(offset, body.length), Math.min(offset + length, body.length)), end: offset + length >= body.length })
  }
}

/** How a slice asks for what it needs of a body in chunks, through its own call. */
export interface ChunkRequests {
  readonly request: RequestChunk
  readonly first: () => Promise<Piece>
}

/** A body in chunks: unsized, read on as the slices ask for it, each slice through `readsFor` its own call. */
export function chunkedAnswer (status: number, headers: readonly Header[], first: Piece, readsFor: (call: SliceCall) => ChunkRequests): Answer {
  const body = new ChunkedBody(first)
  return {
    status,
    headers,
    size: null,
    get held () { return body.held },
    shed: () => { body.shed() },
    slice: (offset, length, call) => body.slice(offset, length, { ...readsFor(call), signal: call.signal })
  }
}
