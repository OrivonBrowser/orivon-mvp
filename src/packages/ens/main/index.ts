// The one door core uses to reach the ENS package: the listing that names it among the packages this build pre-installs (`../../preinstalled.ts`). Nothing else under
// src/packages/ens/ is imported from outside it. Tied to Electron only through the listing's types.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { ENS_DECLARATION_ID } from '../integration/declaration.js'
import { ENS_RECORDS_ID } from '../records/declaration.js'
import { ENS_RECORDS_TAKES } from '../records/groups.js'

/** The site the package is published as: 'Add from a site...' takes this name, and the integration is added from the origin it names. */
export const ENS_ADDRESS = 'ens.orivon.eth'

export const ENS_PACKET: PacketListing = {
  name: 'ens',
  address: ENS_ADDRESS,
  ids: [ENS_DECLARATION_ID, ENS_RECORDS_ID],
  // A refusal of the record page never keeps the resolver, which every `.eth` name needs, from being added.
  optional: [ENS_RECORDS_ID],
  // The record page is granted the groups it asks for, not every group of the codes it uses: an origin that holds a group serves every page of it.
  starts: { [ENS_RECORDS_ID]: { takes: ENS_RECORDS_TAKES } },
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
