// The one door core uses to reach the IPFS package's main side: it starts the package's pinning service when the standards install, gives core the
// internal domain the package's page asks, and lists the package's packet (the node's page) for the build to pre-install. Nothing else under src/packages/ipfs/
// is imported from outside it. Tied to Electron through the service it starts.
import { setServiceRelease } from '../../../main/announce/release-hook.js'
import { originOf } from '../../../main/preinstalled/snapshot.js'
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { InternalPageId } from '../../../main/pages/internal-pages.js'
import { publishPinning } from '../../../main/registry-pinning.js'
import type { SubsystemContext } from '../../../main/registry.js'
import { IPFS_DECLARATION_ID } from '../integration/declaration.js'
import { IPFS_ADDRESS, IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'
import { installPinning } from './pinning/install-pinning.js'
import type { InstalledPinning, PinningInputs } from './pinning/install-pinning.js'
import { pinningDomain } from './pinning/pinning-domain.js'
import { stillHeldWords } from './pinning/pinning-service.js'
import { installedPinningSlot, publishInstalledPinning } from './pinning-slot.js'
import { lendPreviousNode } from './move/install-move.js'

/** The package `orivon.ipfs`, whose packet holds the node's page and the reader's: its site is `ipfs.orivon.eth`, and the name's controller is the publisher the build records for it. */
export const IPFS_PACKET: PacketListing = {
  name: 'ipfs',
  address: IPFS_ADDRESS,
  ids: [IPFS_NODE_DECLARATION_ID, IPFS_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}

/** The pages that draw the package: its GUI is the package page. */
const PAGES: readonly InternalPageId[] = ['package-gui']

/** Starts the person's pinning service in `ctx`, and lets Delete ask it to let go of a site's folders. */
export function installIpfsPackage (ctx: SubsystemContext, inputs: PinningInputs): InstalledPinning {
  const pinning = installPinning(inputs)
  publishPinning(ctx, pinning)
  publishInstalledPinning(ctx, pinning)
  setServiceRelease(async (cids, others) => stillHeldWords(await pinning.service.releaseMany(cids, undefined, others)))
  // An earlier version's node folder and key are lent to the node's page once, when its host starts.
  lendPreviousNode({ folder: inputs.folder, isPrivate: inputs.isPrivate, origin: originOf(IPFS_PACKET), broker: () => ctx.broker })
  return pinning
}

export interface IpfsPackageDeps {
  /** Tells the open pages `topic` happened, with `payload`. */
  readonly publish: (topic: string, payload: unknown, pages: readonly InternalPageId[]) => void
}

/** The internal domains the package answers, by the name the page asks them under. */
export function ipfsPackageDomains (ctx: SubsystemContext, { publish }: IpfsPackageDeps): { readonly pinning: InternalDomain } {
  return { pinning: pinningDomain({ setup: () => installedPinningSlot.get(ctx)?.setup, changed: (view) => { publish('pinning.changed', view, PAGES) } }) }
}
