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
import { followIpfsRows } from './node-follows-row.js'
import { lendEarlierOpenPort } from './node-settings/earlier-open-port.js'
import { installNodeReport } from './node-report/take-node-report.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { lendHostReport, lendHostValues } from '../../../main/integration-host/host-offer-hook.js'
import { IPFS_DECLARATION_ID } from '../integration/declaration.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../lookup-service-offer.js'
import { IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'
import { installNodeSettings } from './node-settings/install-node-settings.js'

export { IPFS_PACKET }
export { keepsRootThrough } from './kept-root.js'
export type { KeepAsk, KeepsRoot } from './kept-root.js'

/** The pages that draw the package: its GUI is the package page. */
const PAGES: readonly InternalPageId[] = ['package-gui']

export interface IpfsPackageInputs extends PinningInputs {
  /** The profile's folder, where the package keeps its own files; without it, and in a private session, they last for the run. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** The browser's earlier setting of opening a port on the router, lent once to the node's page; on when absent. */
  readonly earlierOpenPort?: () => boolean
}

/** Starts the browser's side of the person's pinning service in `ctx`, and lets Delete ask it to let go of a site's folders. */
export function installIpfsPackage (ctx: SubsystemContext, inputs: IpfsPackageInputs): InstalledPinning {
  const pinning = installPinning(inputs)
  publishPinning(ctx, pinning)
  publishInstalledPinning(ctx, pinning)
  setServiceRelease(async (cids, others) => stillHeldWords(await pinning.service.releaseMany(cids, undefined, others)))
  // The node's page starts with the browser once its rows are not Off, so its rows follow the person's node row: no node listens for a person who chose public gateways. The row that reads for a
  // website on a tunnel follows the gateways row: no gateway is asked for a site's code unless the person said yes to the gateways. A private window follows them too, with records that live for the
  // run: the rows it switches Off are the window's own copies, and the profile's are never written.
  if (ctx.integrations !== undefined) followIpfsRows(ctx.integrations, originOf(IPFS_PACKET), inputs.isPrivate ? undefined : inputs.folder)
  // What core reads of the node's settings (whether published sites stay announced, the relay) is read through the hook this fills, from the file an earlier version kept in the profile.
  // The node's page keeps the settings now and takes that file once (`../listing.ts` carries it), so the hook holds the defaults after the move.
  const settings = installNodeSettings({ folder: inputs.folder, isPrivate: inputs.isPrivate })
  // The page keeps the values the person sets on the package's page, so what core reads of them is what the page tells (`./node-report/`): its host takes the page's reports, and is lent beside the
  // earlier choice the cause the announcer asked it to listen for.
  // The person's earlier choice not to open a port is carried once as a withdrawal of the node's `tcp.router` grant, through the broker's own revoke, when the page says it.
  const node = integrationPrincipal(originOf(IPFS_PACKET), IPFS_NODE_DECLARATION_ID)
  const report = installNodeReport({ settings: () => settings, ...(node !== null && { withdrawRouter: async () => { await ctx.broker?.revokePersisted(node, 'tcp.router') } }) })
  if (node !== null) lendHostReport(node, report.take)
  // The reader's page asks a name service for an IPNS record only while the person's lookup-service switch is on: it reads the switch from the values its host is lent, which is what the node's page last reported.
  const reader = integrationPrincipal(originOf(IPFS_PACKET), IPFS_DECLARATION_ID)
  if (reader !== null) lendHostValues(reader, () => ({ [LOOKUP_SERVICE_VALUE]: settings.lookupService() ? LOOKUP_ON : LOOKUP_OFF }))
  // The node's page keeps the person's earlier choice of opening a port once, at its first start: its host is lent the browser's setting until then (`./node-settings/earlier-open-port.ts`).
  lendEarlierOpenPort(originOf(IPFS_PACKET), inputs.earlierOpenPort, report.values)
  return pinning
}

export interface IpfsPackageDeps {
  /** Tells the open pages `topic` happened, with `payload`. */
  readonly publish: (topic: string, payload: unknown, pages: readonly InternalPageId[]) => void
}

/** The internal domains the package answers, by the name the page asks them under. */
export function ipfsPackageDomains (ctx: SubsystemContext, { publish }: IpfsPackageDeps): { readonly pinning: InternalDomain } {
  return {
    pinning: pinningDomain({ setup: () => installedPinningSlot.get(ctx)?.setup, changed: (view) => { publish('pinning.changed', view, PAGES) } })
  }
}
