// What the verifier host and the shell say to each other when the shell answers for a host it serves from a copy it keeps: the request
// handed over, the answer relayed back, and the hosts it serves. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

/** Headers as the pairs they were sent in, so one sent twice stays twice. */
export type HeaderPairs = ReadonlyArray<readonly [string, string]>

/** The most header pairs one relayed head or request may carry, and the most bytes one pair may: both sides check the other's message against them. */
export const MAX_RELAYED_HEADERS = 256
export const MAX_RELAYED_HEADER_BYTES = 16 * 1024

/** Whether `value` is a list of at most `MAX_RELAYED_HEADERS` name and value pairs of strings, none longer than `MAX_RELAYED_HEADER_BYTES`. */
export function isHeaderPairs (value: unknown): value is HeaderPairs {
  return Array.isArray(value) && value.length <= MAX_RELAYED_HEADERS && value.every((pair) => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string' && pair[0].length + pair[1].length <= MAX_RELAYED_HEADER_BYTES)
}

/** The largest piece of a body the shell sends in one message. */
export const RELAY_CHUNK_BYTES = 128 * 1024
/** The bytes the shell may have sent that the host has not yet said it wrote to the socket, per request: a file larger than this never piles up in the host. */
export const RELAY_WINDOW_BYTES = 512 * 1024
/** The requests handed to the shell that are unanswered at once, on either side; a further one is refused. */
export const MAX_RELAYS = 256

/** A request for a host the shell serves from a copy it keeps, as the host read it. The shell answers it with `relay-head`, `relay-body` and `relay-end`, or `relay-error`. */
export interface RelayRequest { readonly type: 'relay-request', readonly id: number, readonly method: string, readonly url: string, readonly headers: HeaderPairs }
/** The client of request `id` left: the shell stops answering it. */
export interface RelayAbort { readonly type: 'relay-abort', readonly id: number }
/** The socket took `bytes` more of request `id`'s body: the shell may send that much more. */
export interface RelayWrote { readonly type: 'relay-wrote', readonly id: number, readonly bytes: number }
export type RelayFromHost = RelayRequest | RelayAbort | RelayWrote

/** The shell's answer to a request it was handed: the head, then the body in pieces of at most `RELAY_CHUNK_BYTES`, then the end; or an error, which fails the client's load. */
export type RelayToHost =
  | { readonly type: 'relay-head', readonly id: number, readonly status: number, readonly headers: HeaderPairs }
  | { readonly type: 'relay-body', readonly id: number, readonly chunk: Uint8Array }
  | { readonly type: 'relay-end', readonly id: number }
  | { readonly type: 'relay-error', readonly id: number, readonly message: string }

/**
 * The origins the shell serves from a copy it keeps, whole each time: a request for one of their hosts is handed to the shell.
 */
export interface ShellServes { readonly type: 'shell-serves', readonly origins: readonly string[] }
