// The one file core imports of the IPFS package's page: its module, the pinning service and the names kept findable. Durable: DOM code over the bridge, nothing of Electron.
import type { PackageGuiModule } from '../../../renderer/pages/package-gui/module.js'
import { NamesPart } from './names-part.js'
import { names } from './names-section.js'
import { PinningPart } from './pinning-part.js'
import { pinning } from './pinning-section.js'

export const ipfsGui: PackageGuiModule = {
  name: 'orivon.ipfs',
  title: 'IPFS',
  sections: [pinning, names],
  parts: [
    { name: 'names', create: (bridge, notify) => new NamesPart(bridge, notify) },
    { name: 'pinning', create: (bridge, notify) => new PinningPart(bridge, notify) }
  ]
}
