// The one door core uses to reach the `.wei` package: the listing that names it among the packages this build pre-installs (`../../preinstalled.ts`). Nothing else under
// src/packages/wei/ is imported from outside it. Tied to Electron only through the listing's types.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { WEI_DECLARATION_ID } from '../integration/declaration.js'

/** The site the package is published as: 'Add from a site...' takes this name, and the integration is added from the origin it names. */
export const WEI_ADDRESS = 'wei.orivon.eth'

export const WEI_PACKET: PacketListing = {
  name: 'wei',
  address: WEI_ADDRESS,
  ids: [WEI_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
