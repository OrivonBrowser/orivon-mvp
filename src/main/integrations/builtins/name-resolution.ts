// ENS, the resolver of `.eth`. It reads Ethereum like any site would, so it uses the read-only Ethereum code and is
// shown as needing setup when nothing answers that.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

export const ENS_ID = 'builtin:ens'

export const nameResolutionSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: ENS_ID, type: 'name-resolution', key: '.eth', name: 'ENS names', provides: ['NAMES_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }], installedAt: 0 }
]
