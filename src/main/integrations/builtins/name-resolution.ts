// ENS, the resolver of `.eth`. It reads Ethereum like any site would, so it uses the read-only Ethereum code and is
// shown as needing setup when nothing answers that.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { ENS_RESOLVER_ID } from '../../../integrations/registry-model.js'

export const ENS_ID = ENS_RESOLVER_ID
/** What the person reads for the ENS resolver, on its row and in the question its provider answers. */
export const ENS_NAME = "Orivon's ENS resolver"

export const nameResolutionSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: ENS_ID, type: 'name-resolution', key: '.eth', name: ENS_NAME, provides: ['NAMES_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }], installedAt: 0 }
]
