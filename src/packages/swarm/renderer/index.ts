// The one file core imports of the Swarm package's page: its module, the storage and the node of the person's own. Durable: DOM code over the bridge, nothing of Electron.
import type { PackageGuiModule } from '../../../renderer/pages/package-gui/module.js'
import { SwarmOwnNodePart } from './swarm-own-node-part.js'
import { SwarmStoragePart } from './swarm-storage-part.js'
import { swarmStorage } from './swarm-storage-section.js'

export const swarmGui: PackageGuiModule = {
  name: 'orivon.swarm',
  title: 'Swarm',
  sections: [swarmStorage],
  parts: [
    { name: 'swarmOwnNode', create: (bridge, notify) => new SwarmOwnNodePart(bridge, notify) },
    { name: 'swarmStorage', create: (bridge, notify) => new SwarmStoragePart(bridge, notify) }
  ]
}
