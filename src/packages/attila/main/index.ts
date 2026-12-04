// The one door core uses to reach the Attila package: the listing that names it in the build's list of packets (`../../../main/preinstalled/packets.ts`). Nothing else under
// src/packages/attila/ is imported from outside it. Tied to Electron through nothing.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { ATTILA_DECLARATION } from '../integration/declaration.js'

/**
 * The package as the build lists it: its site's name, the declaration to add, and who publishes the site. *Provisional*: the name is a subname of its own, apart from the
 * site that serves the score files (`attila.orivon.eth`), and its publisher is the account the listing records, which is how a name with no entry of its own reads
 * (`../../../main/preinstalled/sites.ts`). Creating the name and serving the packet's files at it settles both, and the publisher is read again then. This is the one place
 * the name is written.
 */
export const ATTILA_PACKET: PacketListing = {
  name: 'attila',
  address: 'attila-provider.orivon.eth',
  ids: [ATTILA_DECLARATION.id],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
