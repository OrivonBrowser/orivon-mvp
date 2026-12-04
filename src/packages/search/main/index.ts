// The one door core uses to reach the search package: the listing that names its site for the first start of a profile (`../../../main/preinstalled/packets.ts`). Nothing
// else under src/packages/search/ is imported from outside it. Durable: plain data over the contracts.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { SEARCH_ENGINES } from '../integration/engines.js'

/** The package as the build pre-installs it: the site's name, the nine engines in the order a new profile lists them, and the account that controls the name. */
export const SEARCH_PACKET: PacketListing = {
  name: 'search',
  address: 'search-engines.orivon.eth',
  ids: SEARCH_ENGINES.map((engine) => engine.id),
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
