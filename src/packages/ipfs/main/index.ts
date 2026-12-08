// The one door core uses to reach the IPFS package's main side: it starts the package's pinning service when the standards install, gives core the
// internal domain the package's page asks, and passes on the package's packet listing (`../listing.ts`). Nothing else under src/packages/ipfs/ is imported from
// outside it but that listing, which the build's list of packets reads in plain Node. Tied to Electron through the service it starts.
import { setServiceRelease } from '../../../main/announce/release-hook.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { InternalPageId } from '../../../main/pages/internal-pages.js'
import { publishPinning } from '../../../main/registry-pinning.js'
import type { SubsystemContext } from '../../../main/registry.js'
import { IPFS_PACKET } from '../listing.js'
import { installPinning } from './pinning/install-pinning.js'
import type { InstalledPinning, PinningInputs } from './pinning/install-pinning.js'
import { pinningDomain } from './pinning/pinning-domain.js'
import { stillHeldWords } from '../pinning/pinning-service.js'
import { installedPinningSlot, publishInstalledPinning } from './pinning-slot.js'
import { lendPreviousNode } from './move/install-move.js'
import { followIpfsRows } from './node-follows-row.js'
import { installNodeSettings } from './node-settings/install-node-settings.js'
import { lendLookupService } from './node-settings/lookup-offer.js'
import { nodeSettingsDomain } from './node-settings/node-settings-domain.js'
import { installedNodeSettingsSlot, publishInstalledNodeSettings } from './node-settings/node-settings-slot.js'

export { IPFS_PACKET }
export { keepsRootThrough } from './kept-root.js'
export type { KeepAsk, KeepsRoot } from './kept-root.js'

/** The pages that draw the package: its GUI is the package page. */
const PAGES: readonly InternalPageId[] = ['package-gui']

export interface IpfsPackageInputs extends PinningInputs {
  /** The profile's folder, where the package keeps its own files; without it, and in a private session, they last for the run. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
}

/** Starts the browser's side of the person's pinning service in `ctx`, and lets Delete ask it to let go of a site's folders. */
export function installIpfsPackage (ctx: SubsystemContext, inputs: IpfsPackageInputs): InstalledPinning {
  const pinning = installPinning(inputs)
  publishPinning(ctx, pinning)
  publishInstalledPinning(ctx, pinning)
  setServiceRelease(async (cids, others) => stillHeldWords(await pinning.service.releaseMany(cids, undefined, others)))
  // An earlier version's node folder and key are lent to the node's page once, when its host starts.
  lendPreviousNode({ folder: inputs.folder, isPrivate: inputs.isPrivate, origin: originOf(IPFS_PACKET), broker: () => ctx.broker })
  // The node's page starts with the browser once its rows are not Off, so its rows follow the person's node row: no node listens for a person who chose public gateways. The row that reads for a
  // website on a tunnel follows the gateways row: no gateway is asked for a site's code unless the person said yes to the gateways. A private window follows them too, with records that live for the
  // run: the rows it switches Off are the window's own copies, and the profile's are never written.
  if (ctx.integrations !== undefined) followIpfsRows(ctx.integrations, originOf(IPFS_PACKET), inputs.isPrivate ? undefined : inputs.folder)
  // The node's own settings are the package's: core reads them through the hook this fills, and the package's reader is told the lookup-service switch, which decides whether it asks a name service for an IPNS record.
  const nodeSettings = installNodeSettings({ folder: inputs.folder, isPrivate: inputs.isPrivate })
  publishInstalledNodeSettings(ctx, nodeSettings)
  lendLookupService(originOf(IPFS_PACKET), nodeSettings)
  return pinning
}

export interface IpfsPackageDeps {
  /** Tells the open pages `topic` happened, with `payload`. */
  readonly publish: (topic: string, payload: unknown, pages: readonly InternalPageId[]) => void
}

/** The internal domains the package answers, by the name the page asks them under. */
export function ipfsPackageDomains (ctx: SubsystemContext, { publish }: IpfsPackageDeps): { readonly pinning: InternalDomain, readonly nodeSettings: InternalDomain } {
  return {
    pinning: pinningDomain({ setup: () => installedPinningSlot.get(ctx)?.setup, changed: (view) => { publish('pinning.changed', view, PAGES) } }),
    nodeSettings: nodeSettingsDomain({ settings: () => installedNodeSettingsSlot.get(ctx), changed: (view) => { publish('nodeSettings.changed', view, PAGES) } })
  }
}
