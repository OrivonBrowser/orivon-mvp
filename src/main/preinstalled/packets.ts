// The packages this build pre-installs as sites, one line each: a package's `<NAME>_PACKET`, imported from its door (`src/packages/<name>/main/index.ts`).
// The build turns each package folder into the site's files beside the main build (`scripts/build/bundles/preinstalled-sites-bundle.ts`), and the first
// start of a profile adds the integrations they declare (`./run.ts`), in the order listed here: a package whose integrations score or judge the others goes last, so no
// install waits on asking one. A package's name under `orivon.` is held only by the origin of its listing's address.
import { ATTILA_PACKET } from '../../packages/attila/main/index.js'
import { BOLTZ_PACKET } from '../../packages/boltz/main/index.js'
import { EXTENSIONS_PACKET } from '../../packages/extensions/main/index.js'
import { NODES_PACKET } from '../../packages/nodes/main/index.js'
import { OG_PACKET } from '../../packages/og/main/index.js'
import { SEARCH_PACKET } from '../../packages/search/main/index.js'
import { WEB3_PACKET } from '../../packages/web3/main/index.js'
import type { PacketListing } from '../shipped-bundle/packet.js'

export const PREINSTALLED_PACKETS: readonly PacketListing[] = [
  NODES_PACKET,
  BOLTZ_PACKET,
  WEB3_PACKET,
  OG_PACKET,
  SEARCH_PACKET,
  EXTENSIONS_PACKET,
  ATTILA_PACKET
]
