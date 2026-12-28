// What the package's tests build: the packet as the build makes it, once.
import { builtPackets } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { ATTILA_PACKET } from '../index.js'

let made: Promise<BuiltPacket> | undefined

/** The package's own packet, bundled and assembled as the build does, alone: the build fails here for a package whose manifest or ids are wrong. */
export function builtAttila (root: string): Promise<BuiltPacket> {
  made ??= builtPackets(root, { packets: [ATTILA_PACKET], sites: [] }).then(([built]) => {
    if (built === undefined) throw new Error('the build made no packet')
    return built
  })
  return made
}
