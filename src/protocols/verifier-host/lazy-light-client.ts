// A light client that starts at its first request, so a host that is never asked for what it answers never syncs it.

import type { Eip1193Provider } from '../resolution/eth-net-selection.js'
import type { LightClient } from './service.js'

/** `provider` proves; `servers` asks the same servers for the old history it cannot prove (`LightClient.serverReads`). Either starts the client. */
export function lazyLightClient (start: () => LightClient): { readonly provider: Eip1193Provider, readonly servers: Eip1193Provider, readonly status: LightClient['status'] } {
  let client: LightClient | undefined
  const started = (): LightClient => (client ??= start())
  return {
    provider: { request: async (args) => await started().provider.request(args) },
    servers: { request: async (args) => await started().serverReads.request(args) },
    status: () => client?.status() ?? { state: 'starting' }
  }
}
