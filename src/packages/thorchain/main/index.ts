// The one door core uses to reach the THORChain package: the listing of its packet, which `../../preinstalled.ts` adds to the list of the sites a build pre-installs. The package's
// files are built from `../packet.ts`, and what the browser does with them is the install every added integration takes. Nothing else under src/packages/thorchain/ is imported
// from outside it. Not tied to Electron: the build imports it to make the packet's files.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { SWAP_DECLARATION_ID, THORCHAIN_ADDRESS, THORNODE_DECLARATION_ID } from '../integration/declaration.js'
import { THORCHAIN_PAYMENT_CARRY } from './earlier-legs.js'

/** The package `orivon.thorchain`: its site is `thorchain.orivon.eth`, the THORNode node is added from it, and the name's controller is the publisher the build records for it. */
export const THORCHAIN_PACKET: PacketListing = {
  name: 'thorchain',
  address: THORCHAIN_ADDRESS,
  ids: [THORNODE_DECLARATION_ID, SWAP_DECLARATION_ID],
  later: [SWAP_DECLARATION_ID],
  carries: [THORCHAIN_PAYMENT_CARRY],
  // The vaults name where a swap's deposit is sent, and the price how much it is.
  answeredAlone: ['THORNODE_NET_0_1.inboundAddresses', 'THORNODE_NET_0_1.quote'],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}

export { THORCHAIN_PAYMENT_CARRY }
