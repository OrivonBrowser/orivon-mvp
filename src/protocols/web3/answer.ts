// What one read of a path and query comes to: the status and headers the host serves, how many bytes there are when that is known
// (a body in chunks has no length until its last chunk), and slices of the body by offset. A mount keeps the answer so that the
// next slice asks the chain for nothing it already has.

import type { Web3Chain } from './chain.js'
import { ChunkedBody, type Piece, type RequestChunk } from './chunks.js'
import type { Header } from './headers.js'
import { LIMITS } from './limits.js'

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
  /** The bytes this answer holds while a mount keeps it. */
  readonly held: number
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

/** A body in chunks: unsized, read on as the slices ask for it, each slice through `requestFor` its own call. */
export function chunkedAnswer (status: number, headers: readonly Header[], first: Piece, requestFor: (call: SliceCall) => RequestChunk): Answer {
  const body = new ChunkedBody(first)
  return {
    status,
    headers,
    size: null,
    held: first.body.length + LIMITS.windowBytes,
    slice: (offset, length, call) => body.slice(offset, length, { request: requestFor(call), signal: call.signal })
  }
}
