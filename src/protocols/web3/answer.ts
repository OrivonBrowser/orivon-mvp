// What one read of a path and query comes to: the status and headers the host serves, how many bytes there are when that is known
// (a body in chunks has no length until its last chunk), and slices of the body by offset. A mount keeps the answer so that the
// next slice asks the chain for nothing it already has.

import { ChunkedBody, type Piece, type RequestChunk } from './chunks.js'
import type { Header } from './headers.js'
import { LIMITS } from './limits.js'

export interface Answer {
  readonly status: number
  readonly headers: readonly Header[]
  /** The whole body's length, or null when it is not known before the last chunk. */
  readonly size: number | null
  /** The bytes this answer holds while a mount keeps it. */
  readonly held: number
  slice: (offset: number, length: number) => Promise<{ bytes: Uint8Array, end: boolean }>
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

/** A body in chunks: unsized, read on as the slices ask for it. */
export function chunkedAnswer (status: number, headers: readonly Header[], first: Piece, request: RequestChunk): Answer {
  const body = new ChunkedBody(first, request)
  return {
    status,
    headers,
    size: null,
    held: first.body.length + LIMITS.windowBytes,
    slice: (offset, length) => body.slice(offset, length)
  }
}
