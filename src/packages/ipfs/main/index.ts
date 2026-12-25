// The one door core uses to reach the IPFS package's main side: it starts the package's report sections and the lends of its pages, and lends the node to the list core follows (`./node-subsystem.ts`), when the standards install, and passes on the package's packet listing (`../listing.ts`). Nothing else under src/packages/ipfs/ is imported from
// outside it but that listing, which the build's list of packets reads in plain Node. Tied to Electron through the service it starts.
import { loadOrderOf } from '../../../main/integrations/builtins/loading.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import type { SubsystemContext } from '../../../main/registry.js'
import { apiPortWordOf, portHolderOf } from '../../../main/verifier/page-node.js'
import { rowSourcesOf } from '../../../main/verifier/scheme-claims.js'
import { DEFAULT_LOAD_ORDER } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import type { SchemeRowSource } from '../../../protocols/verifier-host/scheme-row-source.js'
import { IPFS_PACKET } from '../listing.js'
import { EXTRA_ROOTS_READING, EXTRA_ROOTS_VALUE } from '../extra-roots-offer.js'
import { systemRoots } from '../../../protocols/system-roots.js'
import { createPinningSection } from './pinning/pinning-section.js'
import { relayOptions } from '../node/relay.js'
import { followIpfsRows } from './node-follows-row.js'
import { installNodeReport } from './node-report/take-node-report.js'
import { createPublishSection } from './node-report/publish-section.js'
import { lendKeptNamesCarry } from './lend-kept-names-carry.js'
import { lendKeyedCarry } from './lend-keyed-principals-carry.js'
import type { LendKeyedCarry } from './lend-keyed-principals-carry.js'
import { lendPublishingCarry } from './lend-publishing-carry.js'
import type { KeptNamesOwners } from './kept-names-carry.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { lendHostReport, lendHostValues } from '../../../main/integration-host/host-offer-hook.js'
import { clockLeadValues } from '../../../main/verifier/node-clock.js'
import { IPFS_DECLARATION_ID } from '../integration/declaration.js'
import { IPFS_PINNING_DECLARATION_ID } from '../pinning/declaration.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../lookup-service-offer.js'
import { IPFS_NODE_DECLARATION_ID, NODE_API_PORT } from '../node/declaration.js'
import { configureIpfsNode, ipfsNode, lendIpfsNode } from './node-subsystem.js'
import { ipfsGatewaysOn, ipfsNodeRowUsed } from './node-rows.js'
import { installNodeSettings } from './node-settings/install-node-settings.js'
import type { EarlierSetting } from './node-settings/node-settings.js'

export { IPFS_PACKET }
export { publishedAddressesThrough } from './published-roots.js'

/** The package's section of the bug report (`./node-report/publish-section.ts`): what the node's page counted of the calls of its publish and address groups, and where the node stands in being reached. Kept for the process, so a private window's registration adds to the counts a window of the profile made. */
const publishing = createPublishSection()

/** The package's second section: whether the person's pinning service is set and how the pinning page's own setup calls ended, apart from the first because its counts can take most of the keys a section may hold. */
const pinning = createPinningSection()

export interface IpfsPackageInputs {
  /** The profile's folder, where the package keeps its own files; without it, and in a private session, they last for the run. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** What the browser's settings file still holds of the settings an earlier version kept (by the key it wrote them under), read only: until the node's page has taken them, a switch the person turned Off answers Off, in a private window as well. */
  readonly earlierSetting?: EarlierSetting
  /** The principals the browser knows and the id a call for each is handed, for the one-time move of the names sites kept put again that an earlier version wrote in the profile. Without it they stay where they are. */
  readonly keptNamesOwners?: KeptNamesOwners
  /** What the one-time move of who made a lasting address in the node, which an earlier version wrote in the profile, records the ids of each principal with. Without it the file stays where it is. */
  readonly earlierOwners?: Pick<LendKeyedCarry, 'siteIdsOf'>
}

/** Starts the browser's side of the IPFS package in `ctx`. */
export function installIpfsPackage (ctx: SubsystemContext, inputs: IpfsPackageInputs): void {
  // The node: whether the person reads IPFS from it is their node row of "Load sites from", and the reason it gives while that row is Off names the gateways row when it is On. Core follows the node, asks for it and shows where it listens.
  const integrations = ctx.integrations
  const order = (): readonly LoadRow[] => integrations === undefined ? DEFAULT_LOAD_ORDER : loadOrderOf(integrations.entries())
  const rows = (): readonly SchemeRowSource[] => integrations === undefined ? [] : rowSourcesOf(integrations)
  configureIpfsNode({ readFromNode: () => ipfsNodeRowUsed(order(), rows()), gatewaysOn: () => ipfsGatewaysOn(order(), rows()) })
  lendIpfsNode(originOf(IPFS_PACKET))
  // The node's page starts with the browser once its rows are not Off, so its rows follow the person's node row: no node listens for a person who chose public gateways. The row that reads for a
  // website on a tunnel follows the gateways row: no gateway is asked for a site's code unless the person said yes to the gateways. A private window follows them too, with records that live for the
  // run: the rows it switches Off are the window's own copies, and the profile's are never written.
  if (ctx.integrations !== undefined) followIpfsRows(ctx.integrations, originOf(IPFS_PACKET), inputs.isPrivate ? undefined : inputs.folder)
  // This side's copy of the node's settings (the lookup service, the relay) is read from the file the package keeps in the profile; the page's reports keep it current, and until it has told a value the browser's earlier copy answers.
  // The node's page keeps the settings and takes the file an earlier version kept, and the settings it kept in the browser's own file, once (`../listing.ts` carries them); it then tells this side.
  const settings = installNodeSettings({ folder: inputs.folder, isPrivate: inputs.isPrivate, ...(inputs.earlierSetting !== undefined && { earlier: inputs.earlierSetting }) })
  // The page keeps the values the person sets on the package's page, so what core reads of them is what the page tells (`./node-report/`): its host takes the page's reports.
  // The person's earlier choice not to open a port is carried once as a withdrawal of the node's `tcp.router` grant, through the broker's own revoke, when the page says it.
  const node = integrationPrincipal(originOf(IPFS_PACKET), IPFS_NODE_DECLARATION_ID)
  publishing.install(IPFS_PACKET.name)
  // The relay is the person's setting, and the router's port is a way only while the node's integration holds its grant, read from the broker when the report is made, as the broker starts after the standards.
  publishing.follow({ relaySet: () => Object.keys(relayOptions(settings.publishRelay())).length > 0, portOpens: () => node !== null && (ctx.broker?.app.heldSync(node, 'tcp.router') ?? true), apiPort: () => node === null ? undefined : apiPortWordOf(portHolderOf(ctx.broker?.app, node, NODE_API_PORT)), node: () => ipfsNode.state() })
  // The pinning page says whether a service is set, and how its own setup calls ended, through the door its host is lent.
  const pinned = integrationPrincipal(originOf(IPFS_PACKET), IPFS_PINNING_DECLARATION_ID)
  pinning.install(`${IPFS_PACKET.name}-pinning`)
  if (pinned !== null) lendHostReport(pinned, pinning.take)
  const report = installNodeReport({ settings: () => settings, publishing, ...(node !== null && { withdrawRouter: async () => { await ctx.broker?.revokePersisted(node, 'tcp.router') } }) })
  if (node !== null) lendHostReport(node, report.take)
  // The node's page and the reader's page judge records by the time the browser was told, and the node's own clock is moved by it.
  // It also checks certificates against its own list, so it is lent the roots this computer's store adds (`../extra-roots-offer.ts`).
  if (node !== null) {
    // Unset until the store has been read (`extra` answers none for a read that outlasts its wait), so the page never takes a read under way for no roots.
    let extraRoots: string | undefined
    const readRoots = (): void => { void systemRoots.extra().then((roots) => { if (systemRoots.count() !== null) extraRoots = roots.join('\n') }) } // orivon:floating-ok -- the read catches its own failure and answers no roots
    readRoots()
    lendHostValues(node, () => { readRoots(); return { ...clockLeadValues(), [EXTRA_ROOTS_VALUE]: extraRoots ?? EXTRA_ROOTS_READING } })
  }
  // The reader's page asks a name service for an IPNS record only while the person's lookup-service switch is on: it reads the switch from the values its host is lent, which is what the node's page last reported.
  const reader = integrationPrincipal(originOf(IPFS_PACKET), IPFS_DECLARATION_ID)
  if (reader !== null) lendHostValues(reader, () => ({ [LOOKUP_SERVICE_VALUE]: settings.lookupService() ? LOOKUP_ON : LOOKUP_OFF, ...clockLeadValues() }))
  // The names sites kept put again, which an earlier version wrote in the profile, are moved into the node's page under the id each site carries now.
  if (node !== null && inputs.folder !== undefined && !inputs.isPrivate && inputs.keptNamesOwners !== undefined) lendKeptNamesCarry({ folder: inputs.folder, principal: node, ...inputs.keptNamesOwners })
  // Who made a lasting address in the node, which an earlier version wrote in the profile, is moved the same way: every id of each principal is recorded for the page, and the ids a Delete owed it are offered.
  if (node !== null && inputs.folder !== undefined && !inputs.isPrivate && inputs.earlierOwners !== undefined) lendKeyedCarry({ folder: inputs.folder, principal: node, ...inputs.earlierOwners })
  // Whether the node held something published when an earlier version last asked it is moved into the node's page the same way: the page starts the node at launch while it says "held".
  if (node !== null && inputs.folder !== undefined && !inputs.isPrivate) lendPublishingCarry({ folder: inputs.folder, principal: node })
}
