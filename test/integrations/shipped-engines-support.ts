// The search engines the packets of this build add at a profile's first start, read from the packets' own manifests (`out/main/packets/<name>/`), in the order the build lists
// them, so a spec that has to tell them from an engine it adds, or to name the one a new profile searches with, names none: a packet added to the build is told apart with no change
// to a spec. The folders are the ones `build-e2e` wrote, read from the working directory as `packetIntegrationId` reads them.
import { resolve } from 'node:path'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { PACKETS_DIR, readPacketFolder } from '../../src/main/preinstalled/store.js'
import { listedFiles } from '../../src/main/shipped-bundle/listed-files.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'

export interface ShippedEngine {
  /** The id of the row the packet adds: `<origin>#<declaration id>`. */
  readonly id: string
  readonly name: string
  readonly mode: 'web2' | 'web3'
  /** The address the engine searches, `%s` in place of the query. */
  readonly url: string
  /** The engine the packet's listing names as the one that finds a provider by its code (`PacketListing.findsProviders`). */
  readonly findsProviders: boolean
}

/** Every search engine a packet of this build adds at a profile's first start, in the order the build lists the packets and each packet its ids. */
export async function shippedEngines (): Promise<readonly ShippedEngine[]> {
  const engines: ShippedEngine[] = []
  for (const packet of PREINSTALLED_PACKETS) {
    const read = await listedFiles(originOf(packet), await readPacketFolder(resolve('out/main', PACKETS_DIR, packet.name)))
    if (!read.ok) throw new Error(`${packet.name}: ${read.reason}`)
    for (const declaration of read.manifest.integrations ?? []) {
      if (declaration.type === 'search' && packet.ids.includes(declaration.id)) engines.push({ id: `${originOf(packet)}#${declaration.id}`, name: declaration.name, mode: declaration.mode ?? 'web2', url: declaration.url, findsProviders: packet.findsProviders === declaration.id })
    }
  }
  return engines
}
