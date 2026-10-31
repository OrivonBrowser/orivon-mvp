// One request over an injected `fetch`, held to a size cap and a time limit: what a client of a public service reads its answers through.
// The caller's own error type is made by `error`, so a client keeps one failure vocabulary for what it refuses and what it cannot reach.

export type BoundedFetch = (url: string, init?: RequestInit) => Promise<Response>

/** The largest answer read from a service. */
export const MAX_RESPONSE_BYTES = 1024 * 1024
/** Time a service gets to answer one request when the call names no deadline. */
export const ATTEMPT_MS = 12_000

export type RequestFailure = 'invalid' | 'unavailable'

export interface BoundedCall {
  readonly signal?: AbortSignal
  /** When the call must be over (milliseconds since the epoch). */
  readonly deadlineAt?: number
}

export interface BoundedFetchOptions<E extends Error> {
  readonly fetch: BoundedFetch
  readonly error: (failure: RequestFailure, message: string) => E
  readonly isError: (value: unknown) => value is E
  readonly attemptMs?: number
  readonly maxBytes?: number
  readonly now?: () => number
  /** The statuses that mean the service refused the request itself; any other that is not a success is a service that cannot answer. */
  readonly refusedStatuses?: readonly number[]
}

/** Reads the body up to the cap; a longer answer is cancelled and is not an answer. */
async function bodyOf<E extends Error>(response: Response, maxBytes: number, error: (failure: RequestFailure, message: string) => E): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      throw error('unavailable', 'the service answered more than the limit')
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { all.set(chunk, at); at += chunk.byteLength }
  return new TextDecoder().decode(all)
}

/**
 * The body of a 2xx, `null` for a 404, and the caller's error for anything else: `invalid` when the service refused the request,
 * `unavailable` when it could not be reached or answered what is not an answer.
 */
export function createBoundedFetch<E extends Error>(options: BoundedFetchOptions<E>): (url: string, init: RequestInit, call?: BoundedCall) => Promise<string | null> {
  const { fetch, error, isError, attemptMs = ATTEMPT_MS, maxBytes = MAX_RESPONSE_BYTES, now = Date.now, refusedStatuses = [400] } = options
  return async (url, init, call) => {
    const limitMs = call?.deadlineAt === undefined ? attemptMs : Math.max(1, Math.min(attemptMs, call.deadlineAt - now()))
    const signal = call?.signal === undefined ? AbortSignal.timeout(limitMs) : AbortSignal.any([call.signal, AbortSignal.timeout(limitMs)])
    try {
      const response = await fetch(url, { ...init, signal })
      if (!response.ok) {
        // Not waited for: a body nobody reads is closed in the background.
        void response.body?.cancel().catch(() => {})
        if (response.status === 404) return null
        if (refusedStatuses.includes(response.status)) throw error('invalid', 'the service refused the request')
        throw error('unavailable', `the service answered ${String(response.status)}`)
      }
      return await bodyOf(response, maxBytes, error)
    } catch (caught) {
      if (isError(caught)) throw caught
      if (call?.signal?.aborted === true) throw call.signal.reason ?? caught
      throw error('unavailable', 'the service could not be reached')
    }
  }
}
