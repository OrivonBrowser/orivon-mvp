// How a Helios client is made for each chain a light client follows. `light-client.ts` starts, restarts and watches whichever client the
// chain's factory makes, and holds nothing of the chain itself, so a chain whose client is built differently only adds an entry here.

import type { LightClientNetwork } from '../chain-params.js'
import type { ClientBuild } from '../protocol.js'
import { gnosisFactory } from './gnosis-build.js'
import { inRpcForm } from './rpc-form.js'

/** The part of a Helios client the light client uses. */
export interface Helios {
  request: (args: { method: string, params?: unknown }) => Promise<unknown>
  waitSynced: () => Promise<void>
  destroy: () => Promise<void>
}

/** What a client is given: the names of its lane for its two servers (never an address), the checkpoint it starts from, and the files of its package when it has one of its own. */
export interface ClientOptions {
  readonly executionRpc: string
  readonly consensusRpc: string
  readonly checkpoint: string
  readonly build?: ClientBuild
}

export type ClientFactory = (options: ClientOptions) => Promise<Helios>

/** The import is made when the first client starts, so that nothing of Helios loads in a process that never needs a light client. Its package writes a balance and a count in forms of its own, so its answers go through `inRpcForm`, as Gnosis Chain's do. */
const ethereum = (network: 'mainnet' | 'sepolia' | 'hoodi'): ClientFactory => async (options) => {
  const { createHeliosProvider } = await import('@a16z/helios')
  const provider = await createHeliosProvider({ ...options, network, dbType: 'config' }, 'ethereum') as unknown as Helios
  return {
    request: async (args) => inRpcForm(args.method, await provider.request(args)),
    waitSynced: async () => { await provider.waitSynced() },
    destroy: async () => { await provider.destroy() }
  }
}

/** Gnosis Chain's client is the build Orivon makes of Helios (`gnosis-build.ts`), loaded from its pinned files when the first one starts. `undefined`: this build has no client for the chain, and a light client for it does not start. */
export const CLIENT_FACTORIES: Readonly<Record<LightClientNetwork, ClientFactory | undefined>> = {
  mainnet: ethereum('mainnet'),
  sepolia: ethereum('sepolia'),
  hoodi: ethereum('hoodi'),
  gnosis: gnosisFactory()
}
