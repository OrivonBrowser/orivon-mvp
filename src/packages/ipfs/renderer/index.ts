// The one file core imports of the IPFS package's page module: the pinning service. The node's settings are the package's own page now (`../gui/`), which the package page draws beside this module.
// Durable: DOM code over the bridge, nothing of Electron.
import type { PackageGuiModule } from '../../../renderer/pages/package-gui/module.js'
import { PinningPart } from './pinning-part.js'
import { pinning } from './pinning-section.js'

export const ipfsGui: PackageGuiModule = {
  name: 'orivon.ipfs',
  title: 'IPFS',
  sections: [pinning],
  parts: [{ name: 'pinning', create: (bridge, notify) => new PinningPart(bridge, notify) }],
  page: true
}
