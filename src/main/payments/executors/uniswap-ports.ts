// The one read the Uniswap facilitator and executor make beyond the direct transfer's ports: `eth_call` through the person's Ethereum node.
// It is the payments principal's, made on behalf of the paying site, like every other read of a payment.

import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { StandardRouter } from '../../standards/standard-router.js'
import type { CallPort } from './uniswap.js'
import { PortError } from './ports.js'

const ETH_READ = 'ETH_NET_0_1_READONLY'

/** The call port of the site at `origin`. An answer that is not call data, a revert or a node that fails is a port that is unavailable. */
export function createCallPort (callInternal: StandardRouter['callInternal'], origin: string): CallPort {
  return async (to, data, signal) => {
    const answer = await callInternal(PAYMENTS_PRINCIPAL, ETH_READ, 'call', [{ to, data }, 'latest'], { onBehalfOf: origin, signal }).catch(() => { throw new PortError('unavailable') }) as { data?: unknown } | null
    if (!(answer?.data instanceof Uint8Array)) throw new PortError('unavailable')
    return answer.data
  }
}
