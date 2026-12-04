// A name resolver row of `.eth` shaped as the ENS package's own is, for the tests of machinery that is about rows and not about the package: it is a row any resolver could be, added from a site, and
// it carries the id a packet's row has (`<origin>#<declaration id>`, `packetRowId`). The registry's test rows are seeded, so it is shaped as a seeded row; core ships no such row.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { ENS_PACKET } from '../../../packages/ens/main/index.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { originOf } from '../../preinstalled/snapshot.js'

/** The id of the row a packet's declaration `declarationId` adds at a profile's first start: the origin of the site its listing names, a number sign, the id. */
export const packetRowId = (packet: Pick<PacketListing, 'address'>, declarationId: string): string => `${originOf(packet)}#${declarationId}`

const [ENS_DECLARATION_ID = ''] = ENS_PACKET.ids
export const ENS_ID = packetRowId(ENS_PACKET, ENS_DECLARATION_ID)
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
