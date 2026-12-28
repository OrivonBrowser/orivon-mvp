// How long a read of the reader may wait for one block or one record, taken from the time the browser gave the call. A call on a route slower than a direct connection is given more than a direct call
// is (`IntegrationCallContext.deadlineAt`), and the gatherer's own wait, written for a direct connection, would end each block's wait before the call's time was spent.
import { USE_LIMITS } from '../../../contracts/index.js'
import type { IntegrationCallContext } from '../../../contracts/index.js'

/**
 * Everything the call has left, and never more than the longest a call may take: a call with no deadline cannot wait for ever. The gatherer keeps its own wait as the floor (`lengthened`), so a call with
 * little time left waits as it always did, and the call's own signal still ends the wait when the time is spent.
 */
export function callPatienceMs (context: Pick<IntegrationCallContext, 'deadlineAt'>, now: number = Date.now()): number {
  const left = Number.isFinite(context.deadlineAt) ? context.deadlineAt - now : USE_LIMITS.maxCallMs
  return Math.max(0, Math.min(USE_LIMITS.maxCallMs, left))
}
