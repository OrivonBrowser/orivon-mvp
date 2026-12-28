// How the requests of a series are split into calls to `accountOperateMany`: at most `MAX_BATCH_REQUESTS` to a call, and the payloads of a call
// (with what each request carries beside its payload) within the bytes one call of a standard may carry, or within `budget` when the call carries more beside them.
import { USE_LIMITS } from '../../contracts/index.js'
import { MAX_BATCH_REQUESTS } from '../../wallet/account.js'
import type { SignRequest } from '../../wallet/account.js'

/** What a request carries beside its payload (its scheme, path, payload type, context and receive indexes, each bounded), counted whole so that a call never nears the bound. */
export const REQUEST_OVERHEAD_BYTES = 4096

/** The places `[from, to)` of the requests each call carries, in order. A request that alone is more than a call may carry is a call of its own: the Account is the one to refuse its size. */
export function chunksOf (requests: ReadonlyArray<Pick<SignRequest, 'payload'>>, budget: number = USE_LIMITS.callPayloadBytes): Array<readonly [number, number]> {
  const chunks: Array<readonly [number, number]> = []
  let from = 0
  let bytes = 0
  for (const [at, request] of requests.entries()) {
    const weight = request.payload.length + REQUEST_OVERHEAD_BYTES
    if (at > from && (at - from === MAX_BATCH_REQUESTS || bytes + weight > budget)) {
      chunks.push([from, at])
      from = at
      bytes = 0
    }
    bytes += weight
  }
  if (requests.length > from) chunks.push([from, requests.length])
  return chunks
}
