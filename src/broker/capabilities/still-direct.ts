// A call that leaves this computer directly waits first: for the answer about a proxy, for a name, for a free slot. The
// person can put the app behind a tunnel in that time, so the way out is asked again right before anything leaves.
import { fail } from '../errors.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'

/** 'revoked' once `origin` goes through a tunnel, for a call that was checked for the direct way. */
export function assertStillDirect (deps: Pick<CreateBrokerOptions, 'routeFor'>, origin: string): void {
  if (deps.routeFor?.(origin) !== undefined) throw fail('revoked', 'this app goes through a tunnel now, and nothing asked before is sent beside it')
}
