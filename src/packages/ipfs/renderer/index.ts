// The one file core imports of the IPFS package's page: its module, the node's settings and the pinning service. Durable: DOM code over the bridge, nothing of Electron.
import type { PackageGuiModule } from '../../../renderer/pages/package-gui/module.js'
import { NodeSettingsPart } from './node-settings-part.js'
import { nodeSettings } from './node-settings-section.js'
import { PinningPart } from './pinning-part.js'
import { pinning } from './pinning-section.js'

export const ipfsGui: PackageGuiModule = {
  name: 'orivon.ipfs',
  title: 'IPFS',
  sections: [nodeSettings, pinning],
  parts: [
    { name: 'nodeSettings', create: (bridge, notify) => new NodeSettingsPart(bridge, notify) },
    { name: 'pinning', create: (bridge, notify) => new PinningPart(bridge, notify) }
  ]
}
