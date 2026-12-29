// The one door core uses to reach the extensions package: the listing of its packet, which the build turns into a site and the first start of a profile adds. Nothing else
// under src/packages/extensions/ is imported from outside it. Durable: plain data, no Electron.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { UBLOCK_ORIGIN_DECLARATION } from '../integration/declaration.js'

/** The package's site and the declarations a first start adds from it. */
export const EXTENSIONS_PACKET: PacketListing = {
  name: 'extensions',
  address: 'extensions.orivon.eth',
  ids: [UBLOCK_ORIGIN_DECLARATION.id],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
