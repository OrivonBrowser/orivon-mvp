// `orivon.net.localAddresses`: this computer's addresses on its networks, for
// a site that may already be reached from them. Plain data, no handle. Takes
// the broker's own state, like ./net.ts, and holds none.

import type { LookupAddress } from '../../contracts/index.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail } from '../errors.js'
import { reachableAddresses } from '../policy/local-addresses.js'
import { GENERIC_PROXY_PROBE_URL } from '../policy/proxy-guard.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'

export function createLocalAddresses ({ deps, ledger, canonical }: {
  readonly deps: CreateBrokerOptions
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
}): (origin: string) => Promise<readonly LookupAddress[]> {
  return async (origin) => {
    const key = canonical(origin)
    const reachable = (): boolean => ledger.currentGrant(key, 'tcp.listen.network') !== undefined ||
      ledger.currentGrant(key, 'udp.bind.network') !== undefined
    const denied = (): Error => fail('denied', 'this origin holds no grant to be reached from the network')
    if (!reachable()) throw denied()
    // Where a network listener is refused (./net-listen.ts: a route, or a
    // system proxy, T20), the computer's own address is what that route or
    // proxy hides, so none is told.
    if (deps.routeFor?.(key) !== undefined || await deps.proxyConfigured(GENERIC_PROXY_PROBE_URL)) return []
    if (!reachable()) throw denied()
    return reachableAddresses(deps.interfaces?.() ?? {})
  }
}
