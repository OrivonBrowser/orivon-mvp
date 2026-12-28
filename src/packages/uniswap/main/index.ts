// The one door core uses to reach the Uniswap package: the listing of its packet. The package's files are built from `../packet.ts`, and what the browser does with them is the
// install every added integration takes. Nothing else under src/packages/uniswap/ is imported from outside it. Not tied to Electron: the build imports it to make the packet's files.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { SWAP_DECLARATION_ID, UNISWAP_ADDRESS } from '../integration/declaration.js'
import { UNISWAP_PAYMENT_CARRY } from './earlier-legs.js'

/** The package `orivon.uniswap`: its site is `uniswap.orivon.eth`, the Uniswap payment integration is added from it, and the name's controller is the publisher the build records for it. */
export const UNISWAP_PACKET: PacketListing = {
  name: 'uniswap',
  address: UNISWAP_ADDRESS,
  ids: [SWAP_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  carries: [UNISWAP_PAYMENT_CARRY]
}

export { UNISWAP_PAYMENT_CARRY }
