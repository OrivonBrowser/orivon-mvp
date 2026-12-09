// A node the person named is trusted with its answers and no more. What it sends is cut at a size, as the bytes arrive and not after they are all
// held, and a request has a time of its own. Electron-free: it works over the `Response` and the `AbortSignal` it is given.

/** The most bytes any one answer of the node may hold. A list of batches, a reference or a chunk is far smaller than this. */
export const MAX_ANSWER_BYTES = 1024 * 1024

export class AnswerTooLarge extends Error {
  override readonly name = 'AnswerTooLarge'
}

/**
 * `response` with its body ended by an error once it holds more than `max` bytes; one that says in advance that it will is refused at once. A
 * response with no body is returned as it is.
 */
export function cappedAnswer (response: Response, max: number = MAX_ANSWER_BYTES): Response {
  if (response.body === null) return response
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) {
    void response.body.cancel().catch(() => {})
    throw new AnswerTooLarge('the node\'s answer is larger than it may be')
  }
  let seen = 0
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform (chunk, controller) {
      seen += chunk.byteLength
      if (seen > max) controller.error(new AnswerTooLarge('the node\'s answer is larger than it may be'))
      else controller.enqueue(chunk)
    }
  })
  return new Response(response.body.pipeThrough(counter), { status: response.status, statusText: response.statusText, headers: response.headers })
}

/** A signal that ends with `signal` (when given) or after `ms`, whichever comes first. */
export function withinTime (signal: AbortSignal | null | undefined, ms: number): AbortSignal {
  const limit = AbortSignal.timeout(ms)
  return signal === null || signal === undefined ? limit : AbortSignal.any([signal, limit])
}
