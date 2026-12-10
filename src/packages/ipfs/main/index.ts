// The one door core uses to reach the IPFS package's main side: it starts the package's pinning service when the standards install and passes on the package's packet listing (`../listing.ts`). Nothing else under src/packages/ipfs/ is imported from
// outside it but that listing, which the build's list of packets reads in plain Node. Tied to Electron through the service it starts.
import { setServiceRelease } from '../../../main/announce/release-hook.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { publishPinning } from '../../../main/registry-pinning.js'
import type { SubsystemContext } from '../../../main/registry.js'
import { IPFS_PACKET } from '../listing.js'
import { installPinning } from './pinning/install-pinning.js'
import type { InstalledPinning, PinningInputs } from './pinning/install-pinning.js'
import { stillHeldWords } from '../pinning/pinning-service.js'
import { publishInstalledPinning } from './pinning-slot.js'
import { followIpfsRows } from './node-follows-row.js'
import { lendEarlierOpenPort } from './node-settings/earlier-open-port.js'
import { installNodeReport } from './node-report/take-node-report.js'
import { createPublishSection } from './node-report/publish-section.js'
import { createPinAfterPublish } from './pin-after-publish.js'
import { lendKeptNamesCarry } from './lend-kept-names-carry.js'
import { lendKeyedCarry } from './lend-keyed-principals-carry.js'
import type { LendKeyedCarry } from './lend-keyed-principals-carry.js'
import { lendPublishingCarry } from './lend-publishing-carry.js'
import type { KeptNamesOwners } from './kept-names-carry.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { lendHostReport, lendHostValues } from '../../../main/integration-host/host-offer-hook.js'
import { IPFS_DECLARATION_ID } from '../integration/declaration.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../lookup-service-offer.js'
import { IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'
import { installNodeSettings } from './node-settings/install-node-settings.js'

export { IPFS_PACKET }
export { keepsRootThrough } from './kept-root.js'
export type { KeepAsk, KeepsRoot } from './kept-root.js'
export { publishedAddressesThrough, publishedRootsThrough } from './published-roots.js'

/** The package's section of the bug report (`./node-report/publish-section.ts`): what the node's page counted of the calls of its publish and address groups, and where the node stands in being reached. Kept for the process, so a private window's registration adds to the counts a window of the profile made. */
const publishing = createPublishSection()

export interface IpfsPackageInputs extends PinningInputs {
  /** The profile's folder, where the package keeps its own files; without it, and in a private session, they last for the run. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** The browser's earlier setting of opening a port on the router, lent once to the node's page; on when absent. */
  readonly earlierOpenPort?: () => boolean
  /** The sites the browser knows and the roots each announces now, as the site itself would list them: what the copy at the person's pinning service is made from once the node's page counts an announce. Without it no copy is asked for, and core passes none until the sheet of a publish names the service. */
  readonly sites?: {
    readonly callers: () => readonly string[]
    readonly announced: (caller: string, signal: AbortSignal) => Promise<readonly string[]>
  }
  /** The principals the browser knows and the id a call for each is handed, for the one-time move of the names sites kept put again that an earlier version wrote in the profile. Without it they stay where they are. */
  readonly keptNamesOwners?: KeptNamesOwners
  /** What the one-time move of who made a lasting address in the node, which an earlier version wrote in the profile, records the ids of each principal with. Without it the file stays where it is. */
  readonly earlierOwners?: Pick<LendKeyedCarry, 'siteIdsOf'>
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
  // The page keeps the values the person sets on the package's page, so what core reads of them is what the page tells (`./node-report/`): its host takes the page's reports.
  // The person's earlier choice not to open a port is carried once as a withdrawal of the node's `tcp.router` grant, through the broker's own revoke, when the page says it.
  const node = integrationPrincipal(originOf(IPFS_PACKET), IPFS_NODE_DECLARATION_ID)
  publishing.install(IPFS_PACKET.name)
  // The page counts each announce a site's call ended with and says only how many: the copy at the person's pinning service follows the count, with the roots the sites list for themselves.
  if (inputs.sites !== undefined) {
    const copy = createPinAfterPublish({ service: pinning.service, ...inputs.sites })
    publishing.onAnnounced(() => { copy.counted() })
  }
  const report = installNodeReport({ settings: () => settings, publishing, ...(node !== null && { withdrawRouter: async () => { await ctx.broker?.revokePersisted(node, 'tcp.router') } }) })
  if (node !== null) lendHostReport(node, report.take)
  // The reader's page asks a name service for an IPNS record only while the person's lookup-service switch is on: it reads the switch from the values its host is lent, which is what the node's page last reported.
  const reader = integrationPrincipal(originOf(IPFS_PACKET), IPFS_DECLARATION_ID)
  if (reader !== null) lendHostValues(reader, () => ({ [LOOKUP_SERVICE_VALUE]: settings.lookupService() ? LOOKUP_ON : LOOKUP_OFF }))
  // The node's page keeps the person's earlier choice of opening a port once, at its first start: its host is lent the browser's setting until then (`./node-settings/earlier-open-port.ts`).
  lendEarlierOpenPort(originOf(IPFS_PACKET), inputs.earlierOpenPort)
  // The names sites kept put again, which an earlier version wrote in the profile, are moved into the node's page under the id each site carries now.
  if (node !== null && inputs.folder !== undefined && !inputs.isPrivate && inputs.keptNamesOwners !== undefined) lendKeptNamesCarry({ folder: inputs.folder, principal: node, ...inputs.keptNamesOwners })
  // Who made a lasting address in the node, which an earlier version wrote in the profile, is moved the same way: every id of each principal is recorded for the page, and the ids a Delete owed it are offered.
  if (node !== null && inputs.folder !== undefined && !inputs.isPrivate && inputs.earlierOwners !== undefined) lendKeyedCarry({ folder: inputs.folder, principal: node, ...inputs.earlierOwners })
  // Whether the node held something published when an earlier version last asked it is moved into the node's page the same way: the page starts the node at launch while it says "held".
  if (node !== null && inputs.folder !== undefined && !inputs.isPrivate) lendPublishingCarry({ folder: inputs.folder, principal: node })
  return pinning
}
