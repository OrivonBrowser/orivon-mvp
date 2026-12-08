// Registers the verifier: the resolver rules sending every host a protocol
// serves (a `.eth` name, an `ipfs://` address) to its loopback port, the
// certificate check on every session, and the host process, started by the
// first request that needs it (or an address typed that names one) and put to
// sleep once nothing has needed it for a while. Not critical: without it
// every such load fails closed and nothing else changes.

import { join } from 'node:path'
import { app, session } from 'electron'
import type { Subsystem } from '../registry.js'
import { isDevEthName } from '../dev/eth-resolver.js'
import type { EndpointSource, GatherSource, HostLoadChoice, LightClientState, LoadChoice } from '../../protocols/verifier-host/protocol.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { DEFAULT_LOAD_ORDER } from '../../protocols/resolution/load-order.js'
import type { InstalledRows, LoadRow } from '../../protocols/resolution/load-order.js'
import { installDocumentLoadWatch, installFileFailureWatch, installPartitionStamp, installShellAnswerWatch, installWorkerScriptGuard } from './partition-stamp.js'
import { forEachWebsiteSession, websiteSessions } from '../sessions/website-sessions.js'
import { guardsWorkerScripts } from '../sessions/app-workers.js'
import { noteUncheckedAnswer, takeUncheckedAnswer } from '../../loader/electron/unchecked-answers.js'
import { createVerifierRequests } from './verifier-requests.js'
import { createKeptInTheNode } from './kept-in-the-node.js'
import { releaseAtService } from '../announce/release-hook.js'
import { hostFieldsOf, LoadChoicesStore, rowKnownIn } from './load-choices.js'
import { createChoiceWorkers } from './choice-workers.js'
import type { ChoiceWorkers } from './choice-workers.js'
import { CheckpointRenewal } from './checkpoint-renewal.js'
import { HostSupervisor } from './host-supervisor.js'
import { createUncheckedSource } from './unchecked-source.js'
import type { Reloadable, UncheckedSource, UncheckedSourceDeps } from './unchecked-source.js'
import { hostForker } from '../diagnostics/host-fork.js'
import { HOST_LOGIN_FORK } from './host-login-fork.js'
import { TrafficLedger } from './traffic-ledger.js'
import type { IdleCause, ProcessInfo } from './process-supervisor.js'
import { setLaunchRules } from './launch-rules.js'
import { ListeningGate } from './listening-gate.js'
import { resetFirstContacts } from './first-contact-sessions.js'
import { announceNameSchemeChange } from './name-scheme-events.js'
import { hostKeeps, keptNamesCount } from './host-keeps.js'
import { loadProgressEvents, stoppingLoads } from './load-progress-events.js'
import { asksBeaconServers, ethTestSeam, exposeVerifierStart, noteVerifierListening, verifierStartDelayMs } from './test-seam.js'
import { VerifierStore } from './verifier-store.js'
import { lightClientLog } from './status-view.js'
import { createGnosisWiring } from './gnosis-wiring.js'
import { createLightClientSwitches } from './light-client-switches.js'
import { EthServersSource } from './eth-servers-source.js'
import type { EthServers } from './eth-servers.js'
import { createVerifierView } from './verifier-view.js'
import { HostLifecycle } from './host-lifecycle.js'
import { installedSources } from './installed-sources.js'
import { pinnedRecordOf } from './pinned-record.js'
import { installCertificateCheck, installListeningGate } from './session-hooks.js'
import type { SessionHookInputs } from './session-hooks.js'
import { askLoadsAbout, documentServedBy } from './document-loads-store.js'
import { createSiteEvidence } from './site-evidence.js'
import { ethNodeStateFrom } from './ethereum-nodes.js'
import { createNodeAsks } from './node-asks.js'
import { createHostAsks, type ChosenProtocolRowOf, type SourceOf } from './host-asks.js'
import { chosenForCall, type CallKey, type ChosenRow } from './chosen-for-call.js'
import { loadsInFlight } from './loads-in-flight.js'
import { PENDING_RESOLVERS } from './pending-resolvers.js'
import { beaconJson } from './checkpoint-fetch-net.js'
import { buildHostConfig, effectiveLoadOrder, ipfsGatewaysOn, ipfsNodeRowUsed } from './host-config.js'
import type { HostConfigInputs } from './host-config.js'
import { createSiteDataHold } from './site-data-hold.js'
import type { SiteDataHold } from './site-data-hold.js'
import { createStampedChoice } from './stamped-choice.js'
import { anyTabOnVerifiedOrigin } from './tab-on-verified-origin.js'
import type { TabsOfWindow } from './tab-on-verified-origin.js'
import { provideVerifierAccess } from './verifier-access.js'
import { configureSwarmNode, configureSwarmNodeChain, swarmChoiceFlipped, swarmNode } from './swarm-node-subsystem.js'
import { installSwarmNodeKey } from './swarm-node-key-launch.js'
import { followAddressFeeds } from './address-feeds.js'
import { configureIpfsNode, configureIpfsPublishPort, ipfsKeepAnnounced, ipfsKeepReadNames, ipfsNode, ipfsOpenPort, ipfsPublishRelaySet, ipfsPublishingNode, publishPort } from './ipfs-node.js'
import { forgetEvents } from './forget-events.js'
import { RETIRED_EARLY_FILE, retiredSpaces } from './retired-spaces.js'
import { forgetStats } from './forgotten-stats.js'
export { configureIpfsPublishPort, ipfsKeepAnnounced, ipfsNodeKeyStorage, ipfsOpenPort, ipfsPublishRelaySet, ipfsPublishingNode, publishPort as ipfsPublishPort } from './ipfs-node.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { IPFS_NODE_IDENTITY } from '../../protocols/ipfs-node/protocol.js'
import { SWARM_NODE_IDENTITY } from '../../protocols/swarm-node/protocol.js'
import { relayLookup } from '../route/name-relay/pinned-endpoint.js'
import type { RouteService } from '../route/route-service.js'
import { allowedTabChoice } from '../route/site-routes.js'
import { onSystemProxyAppliesChanged, systemProxyAppliesNow } from '../route/system-proxy.js'
import { tabChoiceOfContents, tabChoiceShowing } from '../route/tab-tunnel.js'
import { configureNodeRoute, nodeServingChanged, nodeRouteDecidedBySystem } from './node-route.js'
import { forgetNodeData as forgetNodes } from './forget-node-data.js'
import { removeSwarmChunkFiles } from './swarm-chunk-sweep.js'
import { announceServed, noteServesApplied, serveShell } from './shell-serves.js'
import { followNodes } from './node-notices.js'
export { configurePinnedRecord } from './pinned-record.js'

let hostThroughTunnel = false
/** How long a request to a verifier-served host waits for the host to listen: about three times the slowest start measured (3 s), so a host that never answers still ends in the ordinary error. */
const LISTEN_WAIT_MS = 10_000
let fingerprint: string | undefined
let supervisor: HostSupervisor | undefined
let store: VerifierStore | undefined
let choices: LoadChoicesStore | undefined
let choiceWorkers: ChoiceWorkers | undefined
let lightClient: LightClientState = { state: 'off' }
const logLightClient = lightClientLog()
let hostDown: string | undefined
/** Gnosis Chain's light client: its servers, its checkpoints and what the host last said of it (`gnosis-wiring.ts`). */
const gnosis = createGnosisWiring({ asksServers: () => !lightClientSwitchedOff() && asksBeaconServers(ethTestSeam()), get: async (url, local) => await beaconJson(url, local), now: () => ethTestSeam()?.gnosisClockMs ?? Date.now(), note: (line) => { console[line.level](`[verifier] ${line.text}`) } })
/**
 * What the host asks of main mid-request, and the Ethereum nodes it reads names through, in the person's order. Gnosis Chain's light client asks for a
 * checkpoint each time it starts: none in a test build, which asks no server.
 */
const hostAsks = createHostAsks({
  send: (message) => { supervisor?.send(message) },
  mountSpace: (origin, route) => verifierMountSpace(origin, route),
  partitionSalt: () => verifierStore().partitionSalt(),
  inFlight: (origin, route) => loadsInFlight.has(origin, route),
  checkpoints: { fresh: async () => await gnosis.checkpoints.fresh() },
  relayLookup
})

/** The address schemes integrations claim and the paths of the top-level domains, as the host is told them: in its config at each start, and when they change while it runs. */
const { followFound, ...addressInputs } = followAddressFeeds((message) => { supervisor?.send(message) })

/** The person's integrations changed (a node added, moved, turned off or removed): the host is told the order its names are read in, if it changed. */
export const ethereumNodesChanged = hostAsks.ethereumNodes.changed

/** The host is told the resolvers its names are asked of, and the namespaces closed to it, whenever the person's integrations change (a name resolver added, moved, turned off or removed) or the list of resolvers the build lists that are not added does. */
export const followNameResolvers = (integrations: { readonly onChange: (listener: () => void) => unknown } | undefined): void => { integrations?.onChange(hostAsks.nameResolvers.changed); PENDING_RESOLVERS.onChange(hostAsks.nameResolvers.changed) }

/** The nodes the host may ask for, by name. */
const NODES: ReadonlyMap<string, LocalNodeSubsystem> = new Map([[SWARM_NODE_IDENTITY.name, swarmNode], [IPFS_NODE_IDENTITY.name, ipfsNode]])
/** No host process runs and nothing failed: it has not been needed yet, or it slept after going unused. */
let hostAsleep = true
const listeningGate = new ListeningGate(LISTEN_WAIT_MS)
/** Asks for the host: starts it if it is not running and restarts its idle wait. */
let startHost: () => void = () => {}
/** Whether any open tab shows an origin the verifier serves; set once the shell's windows exist. */
let tabsOnVerifiedOrigin: () => boolean = () => false
const listeners = new Set<() => void>()
/** The person's load order, and whether the node may ask a lookup service. Read at each host start, so a change reaches the next. Until the settings are read, the defaults. */
let loadOrderChoice: () => readonly LoadRow[] = () => DEFAULT_LOAD_ORDER, protocolRowsChoice: () => readonly SchemeRowSource[] = () => [], ipfsLookupServiceChoice: () => boolean = () => true
/** Whether the IPFS node row was Off when the order was last read: a flip is what starts or stops the node. */
let nodeRowWasOff = false
/** The Ethereum servers the light client asks: Orivon's, or the person's. Read at each host start and each time a view is drawn. */
const ethServers = new EthServersSource()
/** Puts the host to sleep so that its next request rebuilds its config; does nothing before the host exists. `settleInstalledSources` does so only when the sources the host was built from are not those there are now. A read in flight is asked again by the code that made it (`verifier-requests.ts`), unless `forgetting`: the person's own clear of what the host held, which no read starts the host again to answer. */
export function idleHost (cause?: IdleCause): void { supervisor?.idle(cause) }
export const settleInstalledSources = (): void => { installedSources.settle(idleHost) }
/** The routes, published after this subsystem starts: read when the host's config is built. */
let routesOf: () => RouteService | undefined = () => undefined

/**
 * The browser-wide tunnel setting changed: the host's direct routes and its fetch are decided when it starts (whether a proxy
 * applies is read once, and the front it signs in to is part of its config), so it sleeps and its next request rebuilds them.
 * The local nodes stop with it. Also called when "Use tunnel to run network nodes" flips: they start on the other path.
 */
export function tunnelDefaultChanged (): void {
  idleHost()
  // Also when the host was not running: a node started for an earlier ask keeps dialling until it is stopped, and a held node too: it starts again on the other path.
  for (const node of NODES.values()) node.recycle()
  nodeServingChanged() // what an instance opened while the nodes served a tunnel does not outlive it
  changed()
}

/** Lets the person's setting, and not only the environment, switch the light client off. Read each time the host builds its config and each time a view is drawn, so a change reaches the next start; `lightClientSettingChanged` makes that next start now. */
export function configureVerifier (options: { lightClientEnabled: () => boolean, windows: () => readonly TabsOfWindow[], servedFromCache: (origin: string) => boolean, siteKeepsData?: (origin: string) => Promise<boolean>, loadOrder?: () => readonly LoadRow[], endpointSources?: () => readonly EndpointSource[], gatherSources?: () => readonly GatherSource[], gatherSourceOf?: SourceOf, protocolRows?: () => readonly SchemeRowSource[], protocolProviderOf?: (handle: string, scheme: string, scope: string | undefined, chosen: ChosenRow) => string | undefined, protocolRowOf?: ChosenProtocolRowOf, installedRows?: () => InstalledRows, integrationEntries?: () => readonly IntegrationEntry[], portHolder?: { readonly of: (principal: string, port: number) => 'page' | 'other' | 'nobody' | undefined, readonly onChange: (listener: () => void) => () => void }, ipfsLookupService?: () => boolean, ipfsPublishRelay?: () => string, ipfsKeepAnnounced?: () => boolean, ipfsKeepReadNames?: () => boolean, ipfsOpenPort?: () => boolean, swarmNodeEnabled?: () => boolean, nodesFollowTunnel?: () => boolean, ethServers?: () => EthServers, gnosisServers?: () => EthServers }): void {
  if (options.nodesFollowTunnel !== undefined) configureNodeRoute({ followTunnel: options.nodesFollowTunnel, nodesTunnel: () => routesOf()?.defaultKind() ?? 'nym', systemProxyApplies: systemProxyAppliesNow, tunnelHasTarget: (kind) => routesOf()?.presentTargetOf(kind) !== undefined })
  // A node fixes its route when it starts and the host its config when it is built, both from the answer about the proxy: when it moves they start again, as when the nodes setting moves (a second call adds nothing).
  onSystemProxyAppliesChanged(tunnelDefaultChanged, nodeRouteDecidedBySystem)
  if (options.loadOrder !== undefined) loadOrderChoice = options.loadOrder
  if (options.protocolRows !== undefined) protocolRowsChoice = options.protocolRows
  installedSources.configure(options)
  if (options.gatherSourceOf !== undefined) hostAsks.sourcesFrom(options.gatherSourceOf)
  // A row the person set Off is answered only for the site they chose it for: main matches the call's key against the keys of the sites its own store holds, never a word of the host's.
  const chosenFor = (key: CallKey) => chosenForCall((row) => loadChoices().choosingOrigins(row), () => verifierStore().partitionSalt(), key)
  const providerOf = options.protocolProviderOf
  const rowOf = options.protocolRowOf
  if (providerOf !== undefined) hostAsks.protocolRowsFrom((handle, scheme, scope, key) => providerOf(handle, scheme, scope, chosenFor(key)), rowOf === undefined ? undefined : (handle, scheme, key, call) => rowOf(handle, scheme, chosenFor(key), call))
  if (options.siteKeepsData !== undefined) siteData = createSiteDataHold({ probe: options.siteKeepsData })
  nodeRowWasOff = !nodeRowUsed()
  if (options.ipfsLookupService !== undefined) ipfsLookupServiceChoice = options.ipfsLookupService
  configureIpfsNode({ ...(options.integrationEntries !== undefined && { entries: options.integrationEntries }), ...(options.portHolder !== undefined && { portHolder: options.portHolder.of }), ...(options.ipfsPublishRelay !== undefined && { publishRelay: options.ipfsPublishRelay }), ...(options.ipfsKeepAnnounced !== undefined && { keepAnnounced: options.ipfsKeepAnnounced }), ...(options.ipfsKeepReadNames !== undefined && { keepReadNames: options.ipfsKeepReadNames }), ...(options.ipfsOpenPort !== undefined && { openPort: options.ipfsOpenPort }), readFromNode: nodeRowUsed, gatewaysOn: () => ipfsGatewaysOn(loadOrderChoice(), protocolRowsChoice()) })
  if (options.swarmNodeEnabled !== undefined) configureSwarmNode({ enabled: options.swarmNodeEnabled, ...(options.integrationEntries !== undefined && { entries: options.integrationEntries }), ...(options.portHolder !== undefined && { portHolder: options.portHolder.of }) })
  if (options.ethServers !== undefined) ethServers.configure(options.ethServers)
  if (options.gnosisServers !== undefined) gnosis.servers.configure(options.gnosisServers)
  lightClientSwitches.enableBy(options.lightClientEnabled)
  options.portHolder?.onChange(() => { if ([ipfsNode.refresh(), swarmNode.refresh()].includes(true)) changed() })
  tabsOnVerifiedOrigin = () => anyTabOnVerifiedOrigin(options.windows(), options.servedFromCache)
}

/** The order the host loads by: the person's, with a test seam's conversion applied, so the config, a later message and the view read the same rows. */
const hostLoadOrder = (): readonly LoadRow[] => effectiveLoadOrder(loadOrderChoice(), ethTestSeam())

/** The order the host loads by now, for the site-info page that offers the rows. */
export const loadOrderInUse = hostLoadOrder
const nodeRowUsed = (): boolean => ipfsNodeRowUsed(loadOrderChoice(), protocolRowsChoice())

/**
 * The load order changed (the registry's data-gathering rows): applied at once. Whether the IPFS node row is Off decides the host's config and whether
 * the node may run, so a flip of it is the source change below. A source that loads by asking a server is built into the host when it starts, so
 * one added, removed or repointed sleeps it. Any other change reaches a running host as the new order, and the node's own reason (it names the gateways row) is drawn again while the node row is Off.
 */
export function loadOrderChanged (): void {
  // The person switched the Swarm node's row: its controller reads the choice again, and the host sleeps so nothing mounted from Swarm outlives a switch-off.
  if (swarmChoiceFlipped()) idleHost()
  const nodeRowOff = !nodeRowUsed()
  const flipped = nodeRowOff !== nodeRowWasOff
  nodeRowWasOff = nodeRowOff
  if (flipped) { ipfsSettingsChanged('source'); return }
  if (nodeRowOff) ipfsNode.reconsider()
  if (installedSources.changed()) idleHost()
  else supervisor?.send({ type: 'load-order', order: hostLoadOrder() })
  changed()
}

/** The person's integrations changed: the installed node is read again, and the host sleeps when where it is or whether it is there changed. */
export function installedNodesChanged (): void {
  const ipfs = ipfsNode.refresh()
  const swarm = swarmNode.refresh()
  if (ipfs || swarm) { idleHost(); changed() }
}

/**
 * The person changed an IPFS setting: applied at once. The source decides the host's config, so the host sleeps and its next
 * request rebuilds it. The others only decide the node's arguments, so only the node stops (a held one starts again at once),
 * and a running host is told whether a name service may be asked for an IPNS record.
 */
export function ipfsSettingsChanged (setting: 'source' | 'lookupService' | 'relay' | 'announce' | 'port' | 'names'): void {
  // `names` is the host's alone, which decides which IPNS names it keeps findable: the node is not stopped for it.
  if (setting === 'names') { supervisor?.send({ type: 'ipfs-keep-names', on: ipfsKeepReadNames() }); return }
  // The node's controller reads its switch again: a node that must not run is stopped and says why, as the Swarm node does.
  if (setting === 'source') ipfsNode.reconsider()
  // The host is told before the node starts again, so that the names sites keep are put to it only while announcing is on.
  if (setting === 'announce') supervisor?.send({ type: 'ipfs-site-names', on: ipfsKeepAnnounced() })
  // Even a node held for what it publishes stops, and starts again with the new arguments.
  ipfsNode.recycle()
  if (setting === 'source') idleHost()
  // A running host asks a name service for an IPNS record only while the lookup service is allowed.
  else if (setting === 'lookupService') supervisor?.send({ type: 'ipfs-lookup', allowed: ipfsLookupServiceChoice() })
  changed()
}

/**
 * Clearing cached data or all history: the IPFS node stops and its block store is deleted, and the salt its partition keys are made with is replaced, so nothing it kept
 * about the sites visited can be read back or asked for; the host exits with what it held in memory (`forget-node-data.ts`).
 */
export async function forgetNodeData (): Promise<void> {
  await forgetNodes({ clearing: () => { forgetEvents.clearing() }, forgetIpfsNode: async () => { await ipfsNode.forget() }, replaceSalt: () => { verifierStore().rotatePartitionSalt() }, saltReplaced: () => { forgetEvents.saltReplaced() }, sleepHost: () => { idleHost({ forgetting: true }) }, hostGone: async () => { await supervisor?.whenGone() }, cleared: () => { forgetEvents.cleared() } })
}

/** Whether the light client may run, and what each change of the person's about it does to the host (`light-client-switches.ts`). */
const lightClientSwitches = createLightClientSwitches({ idleHost: () => { idleHost() }, startHost: () => { startHost() }, changed: () => { changed() }, gnosisServers: gnosis.servers })
export const { forcedOff: lightClientForcedOff, switchedOff: lightClientSwitchedOff, settingChanged: lightClientSettingChanged, restart: restartLightClient, ethServersChanged, gnosisServersChanged } = lightClientSwitches

function changed (): void { for (const listener of listeners) listener() }

/** What the person chose for each site about where it loads from. Exists from the moment the shell is ready; kept in memory only in a private session. */
export function loadChoices (): LoadChoicesStore {
  if (choices === undefined) throw new Error('the verifier has not started')
  return choices
}

/** Drops what is known of what the sites keep in this browser: after Delete or Clear browsing data, the next page load reads it afresh. */
export function siteDataForgotten (): void {
  siteData?.forgetAll()
}

/** Resolves once the service workers a change of the site's choice took off are gone; at once when none is being taken off. */
export async function siteWorkersDropped (origin: string): Promise<void> {
  await choiceWorkers?.settled(origin)
}

/** Which sites a load from a source nothing can check is held for, and the question a use of a held grant asks; set once the broker exists, until when none is. */
let uncheckedSource: UncheckedSource | undefined
export const uncheckedSourceNow = (): UncheckedSource | undefined => uncheckedSource

/** Hands the verifier what it needs to hold a site that holds a broad grant not yet confirmed for a server's files, and to ask the person about it. Called once the broker and the windows exist, which is after this subsystem has started. */
export function configureUncheckedSource<Tab extends Reloadable> (deps: Omit<UncheckedSourceDeps<Tab>, 'choices'>): void {
  uncheckedSource = createUncheckedSource({ ...deps, choices: loadChoices(), heldWords: { carried: hostAsks.nameResolvers.carried, nodeRowOf: hostAsks.ethereumNodes.rowOf } })
  askLoadsAbout(async (origin, row) => await uncheckedSource?.lowers(origin, row))
}

/** What the sites keep in this browser, read while the plain http row is On; none until the reader exists. */
let siteData: SiteDataHold | undefined
const { choiceOf, stampedChoiceOf } = createStampedChoice({
  chosen: (origin) => loadChoices().get(origin),
  held: (origin) => uncheckedSource?.holds(origin) ?? [], settle: async (origin) => await uncheckedSource?.settle(origin),
  httpRowOn: () => hostLoadOrder().some((row) => row.id === 'http' && row.mode === 'on'),
  siteData: () => siteData
})

/** The choice of the site at `origin`, as a request to the host carries it; none before the store exists. */
const choiceFieldsOf = (origin: string): HostLoadChoice => choices === undefined ? {} : hostFieldsOf(choiceOf(origin))

export function verifierStore (): VerifierStore {
  store ??= new VerifierStore(join(app.getPath('userData'), 'verifier'))
  return store
}

// The host runs no Ethereum light client, so no checkpoint is renewed: the renewal is switched off for good and is read only by the status view.
const renewal = new CheckpointRenewal({ store: verifierStore, switchedOff: () => true, changed: () => { changed() }, hostRunning: () => !hostAsleep, restartHost: () => { idleHost(); startHost() }, consensus: () => ethServers.consensus() })

// Exported for `network-service-reapply.ts`: a network service that restarts starts without the certificate check, and it goes on again with these.
export const sessionHooks: SessionHookInputs = { fingerprint: () => fingerprint, hostDown: () => hostDown, hostAsleep: () => hostAsleep, startHost: () => { startHost() }, listeningGate, askRouteOf: (target) => routesOf()?.controller.askRouteOf(target) }

const hostConfigInputs: HostConfigInputs = {
  loadOrder: () => loadOrderChoice(),
  installedSources,
  ipfsLookupServiceChoice: () => ipfsLookupServiceChoice(),
  routesOf: () => routesOf(),
  ethProviders: () => hostAsks.ethereumNodes.entries(),
  nameResolvers: () => hostAsks.nameResolvers.entries(),
  ...addressInputs,
  gnosis: gnosis.hostInputs,
  store: verifierStore,
  lightClientSwitchedOff,
  throughTunnel: (through) => { hostThroughTunnel = through }
}

const { profileOf, loadRouteOf, barredOf, siteProvenance, verifierNameEvidence } = createSiteEvidence({ supervisor: () => supervisor, routesOf: () => routesOf(), tabChoiceOf: tabChoiceShowing, tabChoiceOfContents: (id) => allowedTabChoice(tabChoiceOfContents(id)), choiceOf: choiceFieldsOf, summary: () => verifierView().summary, installedRows: installedSources.rows, documentServedBy, nameRowOf: hostAsks.nameResolvers.rowOf, nodeRowOf: hostAsks.ethereumNodes.rowOf, carriedRowOf: hostAsks.nameResolvers.carried, heldRowOf: hostAsks.nameResolvers.heldRow })
export { siteProvenance, verifierNameEvidence, loadRouteOf }
/** The registry row of the node a handle of the host's node list stands for, with the name the person reads it by (what a proving node named on an answer is held to), and of the name resolver whose registry id a pin or an offer records, as the registry holds it now (what the resolver is worded by). */
export const { ethereumNodes: { rowOf: provingNodeRowOf }, nameResolvers: { heldRow: heldResolverRowOf } } = hostAsks

const { requestHost, verifierCodePartition, verifierMountSpace, verifierContentAddress, verifierEthContentCid, verifierEthRpc, verifierNameRecords, verifierDnslinkValues, verifierIpfsGet, verifierIpfsFolder, verifierIpfsPins, verifierIpfsPinsIn, verifierIpfsPublish, verifierIpfsPublishIn, verifierIpfsPublishing, verifierHostAwake, verifierIpfsUnpinIn, verifierNameForget, verifierRecordFetch, askOutcome } = createVerifierRequests({
  startHost: () => { startHost() },
  listeningGate,
  supervisor: () => supervisor,
  barredOf: (origin, webContentsId) => barredOf(origin, webContentsId),
  choiceOf: choiceFieldsOf,
  profileOf: (origin, webContentsId) => profileOf(origin, webContentsId),
  pinnedRecordOf,
  throughTunnel: () => hostThroughTunnel,
  outcomeAdmitted: hostAsks.nameResolvers.admits, resolverRowOf: hostAsks.nameResolvers.rowOf,
  partitionSalt: () => verifierStore().partitionSalt(),
  generationOf: (principal, profile) => verifierStore().codePartitions.generationOf(principal, profile),
  noteKept: (principal) => { verifierStore().codePartitions.noteKept(principal) },
  noteRead: (principal, topOrigin) => { verifierStore().codePartitions.noteRead(principal, topOrigin) },
  noteKeyed: (principal) => { verifierStore().keyedPrincipals.note(principal) },
  noteAnnounced: (principal) => { verifierStore().codePartitions.noteAnnounced(principal) },
  loads: loadsInFlight
})
export { requestHost, verifierCodePartition, verifierMountSpace, verifierContentAddress, verifierEthContentCid, verifierEthRpc, verifierNameRecords, verifierDnslinkValues, verifierIpfsGet, verifierIpfsFolder, verifierIpfsPins, verifierIpfsPinsIn, verifierIpfsPublish, verifierIpfsPublishIn, verifierIpfsPublishing, verifierHostAwake, verifierRecordFetch, verifierNameForget, askOutcome }

/** What Delete and the removal of a profile's storage let go of in the IPFS node. */
const kept = createKeptInTheNode({ partitions: () => verifierStore().codePartitions, pins: verifierIpfsPinsIn, unpin: verifierIpfsUnpinIn, release: releaseAtService, publish: verifierIpfsPublishIn, profileOf: (origin, webContentsId) => profileOf(origin, webContentsId), barredOf: (origin, webContentsId) => barredOf(origin, webContentsId), announcing: () => (ipfsPublishRelaySet() || ipfsOpenPort()) && ipfsKeepAnnounced(), nodeReady: ipfsPublishingNode.ready, keyed: () => verifierStore().keyedPrincipals, stats: forgetStats, changed: () => { forgetEvents.changed() } })
export const { principalsKeepingFor, forgetCodeFiles, forgetKeptFilesInProfile, retirementsOf: codeRetirementsOf, keptByOthersOf, keys: lastingAddresses } = kept

/** What the verifier host has read from each local node this session (`traffic-ledger.ts`): reads in flight now, and bytes in all, those of earlier hosts included. */
const ledger = new TrafficLedger(new Set(NODES.keys()))

export function nodeTraffic (node: string): { readonly active: number, readonly bytes: number } { return ledger.read(node) }

/** The verifier host's process while it runs, for the popup's memory and uptime rows. */
export function verifierProcessInfo (): ProcessInfo | undefined { return supervisor?.processInfo() }

/** The light client's state in words, for the Settings section and the site-info popover. */
export const verifierView = createVerifierView({ lightClient: () => lightClient, gnosis: gnosis.state, renewal, ethServers, gnosisServers: gnosis.servers, hostAsleep: () => hostAsleep, hostDown: () => hostDown, switchedOff: lightClientSwitchedOff, loadOrder: hostLoadOrder, rowSources: () => protocolRowsChoice(), ipfsLookupService: () => ipfsLookupServiceChoice(), ipfsKeptNames: keptNamesCount })

/** Called whenever what verifierView() says may have changed; returns the unsubscribe. */
export function onVerifierChange (listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Clearing browsing data: the names this install has visited are forgotten, and open tabs draw their addresses again. */
export async function forgetNameSchemes (): Promise<void> {
  await verifierStore().forgetNameSchemes()
  supervisor?.send({ type: 'name-schemes', schemes: {} })
  announceNameSchemeChange()
}

export const verifierSubsystem: Subsystem = {
  name: 'verifier',
  // The port the router forwards to this computer for a published site is taken back when Orivon quits.
  beforeQuit: async () => { await publishPort.stop() },
  beforeReady: () => {
    setLaunchRules(app)
    app.on('session-created', (target) => { installCertificateCheck(target, sessionHooks) })
  },
  afterReady: (ctx) => {
    routesOf = () => ctx.routes
    followFound() // the host never looks up a name under a domain found for a proxy: the record opens before this subsystem, and a host starts after it
    retiredSpaces.writeAhead(ctx.privateSession ? undefined : join(verifierStore().directory, RETIRED_EARLY_FILE))
    removeSwarmChunkFiles(verifierStore().directory).catch((error: unknown) => { console.error('[verifier] the Swarm chunk files and the list of followed feeds an earlier version kept could not be deleted:', error) })
    choices = new LoadChoicesStore(ctx.privateSession ? null : join(app.getPath('userData'), 'verifier', 'load-choices.json'), rowKnownIn(ctx.integrations))
    // Whatever the change, from the popover or not: a worker the old source registered must not outlive the choice of another.
    const workers = createChoiceWorkers(websiteSessions, guardsWorkerScripts, { take: takeUncheckedAnswer, restore: noteUncheckedAnswer })
    choiceWorkers = workers
    choices.onChange((origin) => { if (origin !== null) workers.drop(origin) })
    hostAsks.standardsFrom(() => ctx.standards)
    configureSwarmNodeChain({ router: () => ctx.standards?.router })
    installSwarmNodeKey(ctx.privateSession)
    configureIpfsPublishPort({ folder: ctx.privateSession ? undefined : app.getPath('userData') })
    hostAsks.integrationsFrom(() => ctx.integrations, () => ctx.integrationInstall?.packageNames)
    hostAsks.nodeStateFrom((id) => ethNodeStateFrom(ctx.integrations?.entries().find((entry) => entry.id === id), ctx.integrationHealth))
    BUILTIN_ADDRESSES.learnSchemes((name) => verifierStore().nameScheme(name))
    installCertificateCheck(session.defaultSession, sessionHooks)
    // The shared session and each session of its own a website gets: any of them can load a `.eth` page.
    forEachWebsiteSession((target) => { installPartitionStamp(target, stampedChoiceOf, sessionHooks.askRouteOf); installShellAnswerWatch(target); installWorkerScriptGuard(target); installFileFailureWatch(target); installDocumentLoadWatch(target, sessionHooks.askRouteOf); installListeningGate(target, sessionHooks) })
    const host = new HostSupervisor({
      fork: hostForker({ module: join(__dirname, 'verifier-host.js'), serviceName: 'Orivon verifier', prefix: '[verifier]', unlimited: process.env['ORIVON_VERIFIER_LOG'] === '1', ...HOST_LOGIN_FORK }),
      config: async () => await buildHostConfig(hostConfigInputs),
      events: stoppingLoads({
        starting: () => {
          resetFirstContacts()
          ledger.open()
          hostAsks.hostStarting()
          hostAsleep = false
          listeningGate.starting()
          changed()
        },
        idle: () => {
          resetFirstContacts()
          ledger.fold()
          fingerprint = undefined
          hostDown = undefined
          hostAsks.hostGone()
          hostAsleep = true
          lightClient = { state: 'off' }
          gnosis.hostGone()
          for (const node of NODES.values()) node.verifierIdle()
          noteVerifierListening(false)
          // Whoever asks next starts it, and waits for it to listen.
          listeningGate.starting()
          changed()
        },
        listening: (value) => {
          fingerprint = value
          resetFirstContacts()
          hostDown = undefined
          hostAsleep = false
          noteVerifierListening(true)
          announceServed(host)
          // The forgets a Delete owed are made before a request goes through, so none races the first keep of a site; a request waits for them at most as long as it waits for a host.
          kept.afterOwed(() => { if (fingerprint !== undefined) listeningGate.listening() })
          changed()
        },
        down: (reason) => {
          ledger.fold()
          fingerprint = undefined
          hostAsks.hostGone()
          gnosis.hostGone()
          hostAsleep = false
          hostDown = reason
          noteVerifierListening(false)
          listeningGate.down()
          console.error(`[verifier] ${reason}`)
          changed()
        },
        status: (value) => {
          lightClient = value
          const line = logLightClient(value)
          if (line !== undefined) console[line.level](`[verifier] ${line.text}`)
          if (value.state === 'failed' && value.bootstrapMissing === true) renewal.recoverUnserved()
          changed()
        },
        gnosisStatus: (value) => { for (const line of gnosis.reported(value)) console[line.level](`[verifier] ${line.text}`); changed() },
        ...hostKeeps({ store: verifierStore, choose: () => { renewal.choose() }, changed }),
        ...loadProgressEvents(() => ctx.integrations?.entries() ?? []),
        nodeTraffic: (name, active, bytes) => { ledger.record(name, active, bytes) },
        ...hostAsks.events((reply) => { host.send(reply) }),
        sourceHeld: (notice) => { uncheckedSource?.held(notice).catch((error: unknown) => { console.error('[verifier] could not ask about a held source:', error) }) },
        relay: (message) => { responder.receive(message) },
        servesApplied: noteServesApplied,
        abandoned: () => { responder.abortAll() },
        nodeWanted: (name) => { asks.wanted(name) }
      })
    })
    supervisor = host
    const responder = serveShell(host)
    const asks = createNodeAsks(NODES, (notice) => { host.send(notice) })
    followNodes(NODES, host, changed)
    const lifecycle = new HostLifecycle({
      start: () => { host.start() },
      idle: () => { host.idle() },
      tabShowsVerifiedOrigin: () => tabsOnVerifiedOrigin(),
      checkpointAgeSeconds: () => renewal.usableAgeSeconds(),
      startDelayMs: verifierStartDelayMs,
      privateSession: ctx.privateSession
    })
    startHost = () => {
      // A running host started with no checkpoint, so without a light client: once the servers may be asked again, it sleeps and this start renews.
      if (!hostAsleep && renewal.due()) idleHost()
      lifecycle.request()
    }
    provideVerifierAccess({
      start: () => { startHost() },
      ready: async () => { await listeningGate.whenSettled() },
      // A `.eth` name is read through the Ethereum nodes of the person's order, so one is served while a node is in it.
      servesName: (name) => isDevEthName(name) || ethTestSeam()?.fixtures[name] !== undefined || (hostConfigInputs.ethProviders()?.length ?? 0) > 0
    })
    exposeVerifierStart(() => { startHost() }, () => { host.idle() }, async (network, method, params) => await verifierEthRpc('https://test-network.invalid', method, params, 60_000, undefined, undefined, network))
    lifecycle.refreshAtLaunch()
    app.on('will-quit', () => {
      lifecycle.dispose()
      host.stop()
      // Blocking on purpose: nothing after `will-quit` can be awaited, so an
      // async write here would race process exit and lose whatever the
      // debounce had not yet flushed, the same as a crash would.
      store?.flushSync()
    })
  }
}
