// The one read the Uniswap facilitator and executor make beyond the direct transfer's ports: `eth_call` through the light client's proven read.
// It is the payments principal's, made on behalf of the paying site, like every other read of a payment. The quote it carries sets the cap of
// the swap and the allowances that cap becomes, so an answer the light client did not check is no answer: the person's first node cannot
// choose what the swap may spend.

import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { RouterPortsDeps } from './router-ports.js'
import type { CallPort } from './uniswap.js'
import { PortError } from './ports.js'

const CALL_MS = 15_000

/** The call port of the site at `origin`. An answer the light client did not prove, one that is not call data, a revert or a read that fails is a port that is unavailable. */
export function createCallPort (provenRead: RouterPortsDeps['provenRead'], origin: string): CallPort {
  return async (to, data, signal) => {
    const read = await provenRead('call', [{ to, data }, 'latest'], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: origin, signal, deadlineMs: CALL_MS }).catch(() => { throw new PortError('unavailable') })
    const answer = read.value as { data?: unknown } | null
    if (!read.proven || !(answer?.data instanceof Uint8Array)) throw new PortError('unavailable')
    return answer.data
  }
}
