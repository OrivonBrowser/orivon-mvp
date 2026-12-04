// The packages this build pre-installs as sites, one line each: a package's `<NAME>_PACKET`, imported from its door (`src/packages/<name>/main/index.ts`).
// The build turns each package folder into the site's files beside the main build (`scripts/build/bundles/preinstalled-sites-bundle.ts`), and the first
// start of a profile adds the integrations they declare (`./run.ts`). No package is listed yet.
import type { PacketListing } from '../shipped-bundle/packet.js'

export const PREINSTALLED_PACKETS: readonly PacketListing[] = []
