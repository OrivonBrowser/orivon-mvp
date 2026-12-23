// `orivon.net.localAddresses`: where this computer can be reached, for an origin
// that may already be reached there (`udp.bind.network`). Refused wherever
// ./net-udp.ts refuses a network bind (the page's own tunnel among it), and to
// every page of an origin a tab sends through a tunnel, so a site behind a
// tunnel or a proxy never learns the real addresses.

import type { LookupAddress } from '../../contracts/index.js'
import type { HandleTable } from '../handles/handles.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail } from '../errors.js'
import { GENERIC_PROXY_PROBE_URL } from '../policy/proxy-guard.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import type { CallWay } from '../route/provider.js'

export interface LocalAddressesOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
}

export function createLocalAddresses ({ deps, handleTable, ledger, canonical }: LocalAddressesOptions): (origin: string, way?: CallWay) => Promise<readonly LookupAddress[]> {
  return async function localAddresses (origin, way) {
    const key = canonical(origin)
    const grant = ledger.currentGrant(key, 'udp.bind.network')
    if (grant === undefined || grant.patterns.length === 0) throw fail('denied', 'udp.bind.network is not granted to this origin')
    const refuseRouted = (): void => {
      if (deps.routeFor?.(key, way) !== undefined || deps.tunnelledByTab?.(key) === true) throw fail('denied', 'an app on a tunnel is not told this computer\'s addresses')
    }
    refuseRouted()

    return await handleTable.run(key, { on: 'grant', grantId: grant.id }, async (signal) => {
      if (await deps.proxyConfigured(GENERIC_PROXY_PROBE_URL)) {
        throw fail('denied', 'a system proxy is configured; this computer\'s addresses are not told')
      }
      if (signal.aborted) throw fail('revoked', 'the grant authorising this call was withdrawn')
      // A tunnel may have come into force while the proxy was asked about.
      refuseRouted()
      return deps.localAddresses()
    })
  }
}
