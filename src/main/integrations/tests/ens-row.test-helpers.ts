// A name resolver row of `.eth` shaped as a row Orivon ships is, for the tests of machinery that is about built-in rows and not about the ENS package: `name-resolvers`, `name-row-code`,
// `gateways-in-force` and `publisher-names` read a shipped row's `builtIn` flag, gateways and publisher name, and core ships no `.eth` row of its own. A row is seeded to be a built-in, and a seeded
// row's id has to be `builtin:<name>` (`BUILT_IN_ID`, checked in `integrations/registry-identity.ts`; `registry-edit.test.ts` pins the refusal of any other), so this stand-in cannot carry the id a
// packet's row has: `<origin>#<declaration id>`, an installed row's, which `packetRowId` names and `ens-packet-row.test-helpers.ts` gives the row itself. Core branches on neither id.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { originOf } from '../../preinstalled/snapshot.js'

/** The id of the row a packet's declaration `declarationId` adds at a profile's first start: the origin of the site its listing names, a number sign, the id. */
export const packetRowId = (packet: Pick<PacketListing, 'address'>, declarationId: string): string => `${originOf(packet)}#${declarationId}`

export const ENS_ID = 'builtin:ens'
/** What the person reads for the row. */
export const ENS_NAME = "Orivon's ENS resolver"

export const nameResolutionSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: ENS_ID, type: 'name-resolution', key: '.eth', name: ENS_NAME, provides: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'], gateways: [{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }], uses: [{ code: 'ETH_NET_0_1_READONLY' }, { code: 'ETH_0_1', optional: true }, { code: 'ETH_NET_0_1', optional: true }], installedAt: 0 },
]

/**
 * Puts `.eth` on the integration path in the browser-wide name router, as the registry does in a running browser once a resolver of it is on: a `.eth` host then reads as a name the verifier serves.
 * A test that reads such a host calls it before each case and `noNamesOnThePath` after.
 */
export const ethOnTheIntegrationPath = (): void => { NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: ENS_ID, state: 'on' }] }]) }
export const noNamesOnThePath = (): void => { NAME_ROUTER.setGroups([]) }
