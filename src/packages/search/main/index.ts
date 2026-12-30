// The one door core uses to reach the search package: the listing that names its site for the first start of a profile (`../../preinstalled.ts`). Nothing
// else under src/packages/search/ is imported from outside it. Durable: plain data over the contracts.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { EXPLORE_ID, ORIVON_SEARCH_ID, SEARCH_ENGINES } from '../integration/engines.js'

/** The package as the build pre-installs it: the site's name, the ten engines in the order a new profile lists them, and the account that controls the name. */
export const SEARCH_PACKET: PacketListing = {
  name: 'search',
  address: 'search-engines.orivon.eth',
  ids: SEARCH_ENGINES.map((engine) => engine.id),
  // A profile that holds the other engines is given Orivon Search once, ahead of Explore, so it is the one a person who chose no Web3 engine searches with; a choice names its engine and stays.
  optional: [ORIVON_SEARCH_ID],
  later: [ORIVON_SEARCH_ID],
  starts: { [ORIVON_SEARCH_ID]: { aheadOf: EXPLORE_ID } },
  findsProviders: EXPLORE_ID,
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
