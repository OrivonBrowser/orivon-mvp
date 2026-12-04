// The one door core uses to reach the web3:// package: the listing of its packet, which `../../../main/preinstalled/packets.ts` adds to the list of the sites a build
// pre-installs. The package's files are built from `../packet.ts`, and what the browser does with them is the install every added integration takes. Nothing here is tied to Electron.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { WEB3_ADDRESS, WEB3_DECLARATION_ID } from '../integration/declaration.js'

/** The package `orivon.web3`, a protocol integration for `web3://`: its site is `web3.orivon.eth`, and the name's controller is the publisher the build records for it. */
export const WEB3_PACKET: PacketListing = {
  name: 'web3',
  address: WEB3_ADDRESS,
  ids: [WEB3_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
