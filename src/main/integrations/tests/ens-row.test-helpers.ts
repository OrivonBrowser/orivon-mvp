// A name resolver row of `.eth` shaped as the ENS package is, for the tests of machinery that is about rows and not about the package: it is a row any resolver could be, added from a site. It is no
// built-in row: core ships none.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

export const ENS_ID = 'builtin:ens'
/** What the person reads for the row. */
export const ENS_NAME = "Orivon's ENS resolver"

export const nameResolutionSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: ENS_ID, type: 'name-resolution', key: '.eth', name: ENS_NAME, provides: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'], gateways: [{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }], uses: [{ code: 'ETH_NET_0_1_READONLY' }, { code: 'ETH_0_1', optional: true }, { code: 'ETH_NET_0_1', optional: true }], installedAt: 0 },
]
