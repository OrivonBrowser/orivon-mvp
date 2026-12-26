// The one door core uses to reach the `.og` package: the listing that names it among the packages this build pre-installs (`../../preinstalled.ts`). Nothing else under
// src/packages/og/ is imported from outside it. Tied to Electron only through the listing's types.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { OG_DECLARATION_ID } from '../integration/declaration.js'
import { OG_LIMO_DECLARATION_ID } from '../limo/declaration.js'

/** The site the package is published as: 'Add from a site...' takes this name, and the integration is added from the origin it names. */
export const OG_ADDRESS = 'og.orivon.eth'

export const OG_PACKET: PacketListing = {
  name: 'og',
  address: OG_ADDRESS,
  ids: [OG_DECLARATION_ID, OG_LIMO_DECLARATION_ID],
  // A profile that holds the first resolver is given the second once, below it; a rule that refused the second's network access would leave the first added.
  optional: [OG_LIMO_DECLARATION_ID],
  later: [OG_LIMO_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
