// `orivon.net.localAddresses`: this computer's addresses on its networks, for
// a site that may already be reached from them. Plain data, no handle. Takes
// the broker's own state, like ./net.ts, and holds none.

import type { LookupAddress } from '../../contracts/index.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail } from '../errors.js'
import { classifyAddress } from '../policy/address.js'
import { reachableAddresses } from '../policy/local-addresses.js'
import { GENERIC_PROXY_PROBE_URL } from '../policy/proxy-guard.js'
import type { IntegrationWays } from '../system-proxy/integration-ways.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import type { CallWay } from '../route/provider.js'

const holdsNetworkBind = (ledger: GrantLedger, key: string): boolean =>
  ledger.currentGrant(key, 'tcp.listen.network') !== undefined || ledger.currentGrant(key, 'udp.bind.network') !== undefined

/**
 * The local end of a connection that this computer made, as the page reads it: its address on its network is told only to
 * a site that `localAddresses` would tell, and empty otherwise, as on a connection through a route. The loopback one is
 * no secret.
 */
export function localAddressTold (ledger: GrantLedger, deps: Pick<CreateBrokerOptions, 'tunnelledByTab'>, key: string, address: string): string {
  if (address === '' || classifyAddress(address) === 'loopback') return address
  return holdsNetworkBind(ledger, key) && deps.tunnelledByTab?.(key) !== true ? address : ''
}

export function createLocalAddresses ({ deps, ledger, canonical, ways }: {
  readonly deps: CreateBrokerOptions
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
  /** ./net.ts's own: how an integration on no tunnel leaves this computer. */
  readonly ways?: IntegrationWays | undefined
}): (origin: string, way?: CallWay) => Promise<readonly LookupAddress[]> {
  return async (origin, way) => {
    const key = canonical(origin)
    const reachable = (): boolean => holdsNetworkBind(ledger, key)
    const denied = (): Error => fail('denied', 'this origin holds no grant to be reached from the network')
    // Where a network listener is refused (./net-listen.ts: a route, or a
    // system proxy, T20), and while a tab sends the origin through a tunnel,
    // the computer's own address is what that route or proxy hides, so none
    // is told: neither to a page that runs in a tunnel, nor to another page of its website.
    const tunnelled = (): boolean => deps.routeFor?.(key, way) !== undefined || deps.tunnelledByTab?.(key) === true
    if (!reachable()) throw denied()
    if (tunnelled()) return []
    if (ways?.carries(key) === true ? await ways.behindProxy() : await deps.proxyConfigured(GENERIC_PROXY_PROBE_URL)) return []
    // Read again: the grant or the tunnel may have changed while the proxy was asked about.
    if (!reachable()) throw denied()
    return tunnelled() ? [] : reachableAddresses(deps.interfaces?.() ?? {})
  }
}
