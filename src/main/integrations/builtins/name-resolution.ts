// The resolvers of the names Orivon ships. ENS, the resolver of `.eth`, answers the records of a name, the account a name is paid to and the account that controls it. It reads Ethereum like any
// site would, so it uses the read-only Ethereum code and is shown as needing setup when nothing answers that. Changing where a name points signs with the person's
// Ethereum Crypto and broadcasts through the person's Ethereum network code, never a key or a server of its own: it can do without both, and then only that change
// is unavailable.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { ENS_RESOLVER_ID } from '../../../integrations/registry-model.js'

export const ENS_ID = ENS_RESOLVER_ID
/** What the person reads for the ENS resolver, on its row and in the question its provider answers. */
export const ENS_NAME = "Orivon's ENS resolver"

export const nameResolutionSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: ENS_ID, type: 'name-resolution', key: '.eth', name: ENS_NAME, provides: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'], gateways: [{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }], uses: [{ code: 'ETH_NET_0_1_READONLY' }, { code: 'ETH_0_1', optional: true }, { code: 'ETH_NET_0_1', optional: true }], installedAt: 0 },
]
