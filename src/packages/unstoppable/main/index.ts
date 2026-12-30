// The one door core uses to reach the Unstoppable Domains package: the listing that names it among the packages this build pre-installs (`../../preinstalled.ts`). Nothing
// else under src/packages/unstoppable/ is imported from outside it. Tied to Electron only through the listing's types.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { UNSTOPPABLE_DECLARATION_ID } from '../integration/declaration.js'

/** The site the package is published as: 'Add from a site...' takes this name, and the integration is added from the origin it names. */
export const UNSTOPPABLE_ADDRESS = 'unstoppable.orivon.eth'

export const UNSTOPPABLE_PACKET: PacketListing = {
  name: 'unstoppable',
  address: UNSTOPPABLE_ADDRESS,
  ids: [UNSTOPPABLE_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
