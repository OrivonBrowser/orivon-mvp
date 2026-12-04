// The one door core uses to reach the Helios package: the listing that names it among the packets this build can pre-install. Nothing else under src/packages/helios/ is imported
// from outside it. Not tied to Electron: the build imports it to make the packet's files.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { HELIOS_ADDRESS, HELIOS_DECLARATION_ID } from '../integration/declaration.js'

/** The Helios package as the build lists it: the site `helios.orivon.eth`, its one declaration added, published by the account that controls `orivon.eth`'s names. */
export const HELIOS_PACKET: PacketListing = {
  name: 'helios',
  address: HELIOS_ADDRESS,
  ids: [HELIOS_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
