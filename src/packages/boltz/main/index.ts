// The one door core uses to reach the Boltz package: the listing of its packet, which `src/packages/preinstalled.ts` carries. Nothing else under src/packages/boltz/ is imported from outside it.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { BOLTZ_DECLARATION_ID, BOLTZ_PACKAGE, SWAP_DECLARATION_ID } from '../integration/declaration.js'
import { BOLTZ_PAYMENT_CARRY } from './earlier-legs.js'

/**
 * The Boltz package as a packet: its site is added from `boltz.orivon.eth`, and the first start adds the two integrations it declares, the node and the swap. The name has no entry of its own yet, so its publisher
 * is the account that owns `orivon.eth` (`../../../main/preinstalled/sites.ts` says how an unminted subname reads); the entry is read again, and set again here, when the name is created and published.
 */
export const BOLTZ_PACKET: PacketListing = {
  name: BOLTZ_PACKAGE,
  address: 'boltz.orivon.eth',
  ids: [BOLTZ_DECLARATION_ID, SWAP_DECLARATION_ID],
  later: [SWAP_DECLARATION_ID],
  carries: [BOLTZ_PAYMENT_CARRY],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}

export { BOLTZ_PAYMENT_CARRY }
