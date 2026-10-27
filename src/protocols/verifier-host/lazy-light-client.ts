// A light client that starts at its first request, so a host that is never asked for what it answers never syncs it.

import type { Eip1193Provider } from '../ens/resolver.js'
import type { LightClient } from './service.js'

export function lazyLightClient (start: () => LightClient): { readonly provider: Eip1193Provider, readonly status: LightClient['status'] } {
  let client: LightClient | undefined
  return { provider: { request: async (args) => await (client ??= start()).provider.request(args) }, status: () => client?.status() ?? { state: 'starting' } }
}
