// Where the Ethereum servers come from and whether the host was built with them: the settings are read through `read`, each
// time one is needed, and a change restarts the host only when it changes the servers a request would go to.

import { effectiveEthServers, sameEthServers } from './eth-servers.js'
import type { EthServers } from './eth-servers.js'

export class EthServersSource {
  private read: () => EthServers
  private applied: EthServers | undefined

  /** `orivons`: the servers asked until `configure` is called; Ethereum's by default, Gnosis Chain's for its own source. */
  constructor (orivons: () => EthServers = () => effectiveEthServers({ choice: 'orivon', rpcs: '', beacon: '' })) {
    this.read = orivons
  }

  /** Until this is called, Orivon's servers. */
  configure (read: () => EthServers): void {
    this.read = read
  }

  /** The servers asked now. */
  current (): EthServers {
    return this.read()
  }

  /** The beacon server the light client bootstraps from, and whether it is on this computer or a home network. */
  consensus (): { readonly url: string, readonly local: boolean } {
    const { consensusRpc, localEndpoints } = this.read()
    return { url: consensusRpc, local: localEndpoints.includes(consensusRpc) }
  }

  /** The servers a host is being built with, remembered so that `changed` can tell. */
  forHost (): EthServers {
    this.applied = this.read()
    return this.applied
  }

  /** The servers the host was last built with (or, before there is a host, the ones asked now): the servers a client the host starts is given. */
  hosted (): EthServers {
    return this.applied ?? this.read()
  }

  /** Whether the servers asked now are not those the host was built with (remembering them). An address typed while Orivon's servers are chosen changes nothing. */
  changed (): boolean {
    const now = this.read()
    if (this.applied !== undefined && sameEthServers(this.applied, now)) return false
    this.applied = now
    return true
  }
}
