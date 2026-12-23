// How the build's list names the AI models package, apart from the door because the build reads the list in plain Node: the site its integration is added from, which of it is added, and who publishes it. The name's
// controller is the publisher the build records for it. `carries` moves a setting an earlier version kept for the connections into the package's page.
import type { PacketListing } from '../../main/shipped-bundle/packet.js'
import { PAID_SETTING } from './carry-wire.js'
import { MODELS_ADDRESS, MODELS_DECLARATION_ID } from './integration/declaration.js'

/** The package `orivon.models`: its site is `models.orivon.eth`. */
export const MODELS_PACKET: PacketListing = {
  name: 'models',
  address: MODELS_ADDRESS,
  ids: [MODELS_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  carries: [{ setting: PAID_SETTING, to: MODELS_DECLARATION_ID }]
}
