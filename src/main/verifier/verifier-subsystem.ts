// Registers the verifier: the resolver rules sending every host a protocol
// serves (a name under a top-level domain, an address of an installed scheme) to its loopback port, the
// certificate check on every session, and the host process, started by the
// first request that needs it (or an address typed that names one) and put to
// sleep once nothing has needed it for a while. Not critical: without it
// every such load fails closed and nothing else changes.

import { join } from 'node:path'
import { app, session } from 'electron'
import type { Subsystem } from '../registry.js'
import { isDevEthName } from '../dev/eth-resolver.js'
import type { EndpointSource, GatherSource, HostLoadChoice, LoadChoice } from '../../protocols/verifier-host/protocol.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'
import { ADDRESSES } from '../../protocols/address.js'
import { DEFAULT_LOAD_ORDER } from '../../protocols/resolution/load-order.js'
import type { InstalledRows, LoadRow } from '../../protocols/resolution/load-order.js'
import type { SiteIds } from './site-ids.js'
import type { EndedIds } from '../integration-host/forget-ids.js'
import { installDocumentLoadWatch, installFileFailureWatch, installPartitionStamp, installSharedCookieGuard, installShellAnswerWatch, installWorkerScriptGuard } from './partition-stamp.js'
import { forEachWebsiteSession, websiteSessions } from '../sessions/website-sessions.js'
import { guardsWorkerScripts } from '../sessions/app-workers.js'
import { noteUncheckedAnswer, takeUncheckedAnswer } from '../../loader/electron/unchecked-answers.js'
import { createVerifierRequests } from './verifier-requests.js'
import { createKeptInTheNode } from './kept-in-the-node.js'
import { hostFieldsOf, LoadChoicesStore, rowKnownIn } from './load-choices.js'
import { createChoiceWorkers } from './choice-workers.js'
import type { ChoiceWorkers } from './choice-workers.js'
import { HostSupervisor } from './host-supervisor.js'
import { createUncheckedSource } from './unchecked-source.js'
import type { Reloadable, UncheckedSource, UncheckedSourceDeps } from './unchecked-source.js'
import { hostForker } from '../diagnostics/host-fork.js'
import { HOST_LOGIN_FORK } from './host-login-fork.js'
import type { IdleCause, ProcessInfo } from './process-supervisor.js'
import { setLaunchRules } from './launch-rules.js'
import { ListeningGate } from './listening-gate.js'
import { resetFirstContacts } from './first-contact-sessions.js'
import { announceNameSchemeChange } from './name-scheme-events.js'
import { hostKeeps } from './host-keeps.js'
import type { SettingsStore } from '../settings/settings-store.js'
import { loadProgressEvents, stoppingLoads } from './load-progress-events.js'
import { ethTestSeam, exposeVerifierStart, noteVerifierListening, verifierStartDelayMs } from './test-seam.js'
import { VerifierStore } from './verifier-store.js'
import { createVerifierView, hostConditionWords } from './verifier-view.js'
import { verifierPageLoads } from './page-loads.js'
import { pageAsked, retryWhenPossible } from './retry-now.js'
import { HostLifecycle } from './host-lifecycle.js'
import { installedSources } from './installed-sources.js'
import { pinnedRecordOf } from './pinned-record.js'
import { installCertificateCheck, installListeningGate } from './session-hooks.js'
import { notePageAsked } from '../integration-host/pages-asked.js'
import type { SessionHookInputs } from './session-hooks.js'
import { askLoadsAbout, documentServedBy } from './document-loads-store.js'
import { createSiteEvidence } from './site-evidence.js'
import { createHostAsks, type ChosenProtocolRowOf, type SourceOf } from './host-asks.js'
import { chosenForCall, type CallKey, type ChosenRow } from './chosen-for-call.js'
import { loadsInFlight } from './loads-in-flight.js'
import { PENDING_RESOLVERS } from './pending-resolvers.js'
import { buildHostConfig, effectiveLoadOrder } from './host-config.js'
import { skipDeclaredPorts } from './loopback-port.js'
import { declaredListensOf } from './page-node.js'
import type { PortHolder } from './page-node.js'
import type { HostConfigInputs } from './host-config.js'
import { createSiteDataHold } from './site-data-hold.js'
import type { SiteDataHold } from './site-data-hold.js'
import { createStampedChoice } from './stamped-choice.js'
import { answeringRequests, watchOpenRequests } from './open-requests-sessions.js'
import { anyTabOnVerifiedOrigin } from './tab-on-verified-origin.js'
import type { TabsOfWindow } from './tab-on-verified-origin.js'
import { provideVerifierAccess } from './verifier-access.js'
import { createWarmFor, type WarmSources } from './warm-sources.js'
import { configureLocalNodes, eachLocalNode, followLocalNodes, localNodeReads, localNodeChoicesFlipped, refreshLocalNodes } from './local-nodes.js'
import { followAddressFeeds } from './address-feeds.js'
import { forgetEvents } from './forget-events.js'
import { RETIRED_EARLY_FILE, retiredSpaces } from './retired-spaces.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { relayLookup } from '../route/name-relay/pinned-endpoint.js'
import type { RouteService } from '../route/route-service.js'
import { allowedTabChoice } from '../route/site-routes.js'
import { onSystemProxyAppliesChanged, systemProxyAppliesNow } from '../route/system-proxy.js'
import { choiceOfPage, tabChoiceShowing } from '../route/tab-tunnel.js'
import { defaultTunnelOfBuild } from '../route/tunnel-keys.js'
import { tunnelNames, tunnelsSignature } from './tunnel-names.js'
import { configureNodeRoute, nodeServingChanged, nodeRouteDecidedBySystem } from './node-route.js'
import { forgetNodeData as forgetNodes } from './forget-node-data.js'
import { announceServed, noteServesApplied, serveShell } from './shell-serves.js'
import { followNode } from './follow-node.js'
export { configurePinnedRecord } from './pinned-record.js'

let hostThroughTunnel = false
/** How long a request to a verifier-served host waits for the host to listen: about three times the slowest start measured (3 s), so a host that never answers still ends in the ordinary error. */
const LISTEN_WAIT_MS = 10_000
let fingerprint: string | undefined
let supervisor: HostSupervisor | undefined
let store: VerifierStore | undefined
let choices: LoadChoicesStore | undefined
let choiceWorkers: ChoiceWorkers | undefined
let hostDown: string | undefined
/**
 * What the host asks of main mid-request, and the nodes it reads names through, in the person's order.
 */
const hostAsks = createHostAsks({
  send: (message) => { supervisor?.send(message) },
  mountSpace: (origin, route) => verifierMountSpace(origin, route),
  partitionSalt: () => verifierStore().partitionSalt(),
  inFlight: (origin, route) => loadsInFlight.has(origin, route),
  relayLookup
})

/** The address schemes integrations claim and the paths of the top-level domains, as the host is told them: in its config at each start, and when they change while it runs. */
const { followFound, ...addressInputs } = followAddressFeeds((message) => { supervisor?.send(message) })

/** The host is told the resolvers its names are asked of, and the namespaces closed to it, whenever the person's integrations change (a name resolver added, moved, turned off or removed) or the list of resolvers the build lists that are not added does. */
export const followNameResolvers = (integrations: { readonly onChange: (listener: () => void) => unknown } | undefined): void => { integrations?.onChange(hostAsks.nameResolvers.changed); PENDING_RESOLVERS.onChange(hostAsks.nameResolvers.changed) }

/** No host process runs and nothing failed: it has not been needed yet, or it slept after going unused. */
let hostAsleep = true
const listeningGate = new ListeningGate(LISTEN_WAIT_MS)
const pageLoads = verifierPageLoads({ hostComing: () => listeningGate.coming(), pageAsked })
/** Asks for the host: starts it if it is not running and restarts its idle wait. */
let startHost: () => void = () => {}
/** Whether any open tab shows an origin the verifier serves; set once the shell's windows exist. */
let tabsOnVerifiedOrigin: () => boolean = () => false
const listeners = new Set<() => void>()
/** The person's load order. Read at each host start, so a change reaches the next. Until the settings are read, the default. */
let loadOrderChoice: () => readonly LoadRow[] = () => DEFAULT_LOAD_ORDER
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
  for (const node of eachLocalNode()) node.recycle()
  nodeServingChanged() // what an instance opened while the nodes served a tunnel does not outlive it
  changed()
}

/** The installed integrations, for the names of the tunnels; none until they are read. */
let tunnelRows: () => readonly IntegrationEntry[] = () => []
/** The tunnels the running host was told of (`tunnelsSignature`); undefined before any host was built. */
let toldTunnels: string | undefined

/** The rows protocols brought and the provider of a claimed scheme's row, for starting ahead of Enter what would serve a typed address. */
let warmRows: Pick<WarmSources, 'protocolRows' | 'providerOf'> = {}

/** Gives the verifier the places it reads the person's choices from. */
export function configureVerifier (options: { windows: () => readonly TabsOfWindow[], servedFromCache: (origin: string) => boolean, siteKeepsData?: (origin: string) => Promise<boolean>, loadOrder?: () => readonly LoadRow[], endpointSources?: () => readonly EndpointSource[], gatherSources?: () => readonly GatherSource[], gatherSourceOf?: SourceOf, protocolRows?: () => readonly SchemeRowSource[], protocolProviderOf?: (handle: string, scheme: string, scope: string | undefined, chosen: ChosenRow) => string | undefined, protocolRowOf?: ChosenProtocolRowOf, installedRows?: () => InstalledRows, integrationEntries?: () => readonly IntegrationEntry[], portHolder?: { readonly of: (principal: string, port: number) => PortHolder | undefined, readonly onChange: (listener: () => void) => () => void }, settings?: Pick<SettingsStore, 'get' | 'onChange'>, nodesFollowTunnel?: () => boolean }): void {
  if (options.nodesFollowTunnel !== undefined) configureNodeRoute({ followTunnel: options.nodesFollowTunnel, nodesTunnel: () => routesOf()?.defaultKind() ?? defaultTunnelOfBuild(), systemProxyApplies: systemProxyAppliesNow, tunnelHasTarget: (kind) => routesOf()?.targetOf(kind) !== undefined })
  // A node fixes its route when it starts and the host its config when it is built, both from the answer about the proxy: when it moves they start again, as when the nodes setting moves (a second call adds nothing).
  onSystemProxyAppliesChanged(tunnelDefaultChanged, nodeRouteDecidedBySystem)
  if (options.integrationEntries !== undefined) tunnelRows = options.integrationEntries
  if (options.loadOrder !== undefined) loadOrderChoice = options.loadOrder
  installedSources.configure(options)
  if (options.gatherSourceOf !== undefined) hostAsks.sourcesFrom(options.gatherSourceOf)
  // A row the person set Off is answered only for the site they chose it for: main matches the call's key against the keys of the sites its own store holds, never a word of the host's.
  const chosenFor = (key: CallKey) => chosenForCall((row) => loadChoices().choosingOrigins(row), () => verifierStore().partitionSalt(), key)
  const providerOf = options.protocolProviderOf
  warmRows = { protocolRows: options.protocolRows, providerOf }
  const rowOf = options.protocolRowOf
  if (providerOf !== undefined) hostAsks.protocolRowsFrom((handle, scheme, scope, key) => providerOf(handle, scheme, scope, chosenFor(key)), rowOf === undefined ? undefined : (handle, scheme, key, call) => rowOf(handle, scheme, chosenFor(key), call))
  if (options.siteKeepsData !== undefined) siteData = createSiteDataHold({ probe: options.siteKeepsData })
  configureLocalNodes({ ...(options.integrationEntries !== undefined && { entries: options.integrationEntries }), ...(options.portHolder !== undefined && { holder: options.portHolder.of }) })
  // A node seeded its last choice when it was lent: read every node's choice again here, so a choice written into a row since then is not taken for a change at the first change of the order. One written later arrives as such a change (`loadOrderChanged`).
  localNodeChoicesFlipped()
  options.portHolder?.onChange(() => { if (refreshLocalNodes()) changed() })
  tabsOnVerifiedOrigin = () => anyTabOnVerifiedOrigin(options.windows(), options.servedFromCache)
}

/** The order the host loads by: the person's, with a test seam's conversion applied, so the config, a later message and the view read the same rows. */
const hostLoadOrder = (): readonly LoadRow[] => effectiveLoadOrder(loadOrderChoice(), ethTestSeam())

/** The order the host loads by now, for the site-info page that offers the rows. */
export const loadOrderInUse = hostLoadOrder

/**
 * The load order changed (the registry's data-gathering rows): applied at once. The person's choice for a node is a row of it, which decides the host's config and whether the node may run, so the nodes are asked whether
 * theirs flipped (`localNodeChoicesFlipped`): a node that must not run is stopped and says why, and the host sleeps so that its next start builds its config afresh. A source that loads by asking a server is built into the host when it starts, so
 * one added, removed or repointed sleeps it. Any other change reaches a running host as the new order.
 */
export function loadOrderChanged (): void {
  if (localNodeChoicesFlipped()) idleHost()
  if (installedSources.changed()) idleHost()
  else supervisor?.send({ type: 'load-order', order: hostLoadOrder() })
  changed()
}

/** The person's integrations changed: the installed node is read again, and the host sleeps when where it is or whether it is there changed. */
export function installedNodesChanged (): void {
  // The host holds a port, a front and a name for each tunnel it was started with.
  if (toldTunnels !== undefined && toldTunnels !== tunnelsSignature(tunnelRows())) { toldTunnels = undefined; idleHost() }
  if (refreshLocalNodes()) { idleHost(); changed() }
}

/**
 * Clearing cached data or all history: the salt the partition keys are made with is replaced, so nothing a node kept about the sites visited can be read back or asked for (a node that runs as a page deletes its own store when it is told
 * the clear); the host exits with what it held in memory (`forget-node-data.ts`).
 */
export async function forgetNodeData (): Promise<void> {
  await forgetNodes({ clearing: () => { forgetEvents.clearing() }, replaceSalt: () => { verifierStore().rotatePartitionSalt() }, saltReplaced: () => { forgetEvents.saltReplaced() }, sleepHost: () => { idleHost({ forgetting: true }) }, hostGone: async () => { await supervisor?.whenGone() }, cleared: () => { forgetEvents.cleared() } })
}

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
  uncheckedSource = createUncheckedSource({ ...deps, choices: loadChoices(), heldWords: { carried: hostAsks.nameResolvers.carried, nodeRowOf: hostAsks.providerHandles.rowOf } })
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
  if (store === undefined) {
    store = new VerifierStore(join(app.getPath('userData'), 'verifier'))
    // A running host holds its own copy of what a name was last proved as; one that is asleep reads the file when it starts.
    store.onSiteForgotten = (host) => { supervisor?.request({ kind: 'name-forget', host }).catch(() => {}) } // orivon:floating-ok -- no host, nothing to forget
  }
  return store
}

// Exported for `network-service-reapply.ts`: a network service that restarts starts without the certificate check, and it goes on again with these.
export const sessionHooks: SessionHookInputs = { fingerprint: () => fingerprint, hostDown: () => hostDown, hostAsleep: () => hostAsleep, startHost: () => { startHost() }, listeningGate, pageAsked: (page) => { notePageAsked(); pageLoads.asked(page) }, askRouteOf: (target) => routesOf()?.controller.askRouteOf(target) }

const hostConfigInputs: HostConfigInputs = {
  loadOrder: () => loadOrderChoice(),
  installedSources,
  routesOf: () => routesOf(),
  tunnelNames: () => tunnelNames(tunnelRows()),
  nameResolvers: () => hostAsks.nameResolvers.entries(),
  ...addressInputs,
  store: verifierStore,
  throughTunnel: (through) => { hostThroughTunnel = through }
}

const { profileOf, loadRouteOf, barredOf, siteProvenance, verifierNameEvidence } = createSiteEvidence({ supervisor: () => supervisor, routesOf: () => routesOf(), tabChoiceOf: tabChoiceShowing, tabChoiceOfContents: (id) => allowedTabChoice(choiceOfPage(id)), choiceOf: choiceFieldsOf, summary: () => hostConditionWords(hostDown), installedRows: installedSources.rows, documentServedBy, nameRowOf: hostAsks.nameResolvers.rowOf, nodeRowOf: hostAsks.providerHandles.rowOf, carriedRowOf: hostAsks.nameResolvers.carried, heldRowOf: hostAsks.nameResolvers.heldRow })
export { siteProvenance, verifierNameEvidence, loadRouteOf }
/** The registry row of the provider a handle of a resolver's reply stands for, with the name the person reads it by (what a proving provider named on an answer is held to), and of the name resolver whose registry id a pin or an offer records, as the registry holds it now (what the resolver is worded by). */
export const { providerHandles: { rowOf: provingNodeRowOf }, nameResolvers: { heldRow: heldResolverRowOf } } = hostAsks

const { requestHost, verifierCodePartition, verifierMountSpace, verifierContentAddress, verifierNameContentCid, verifierCanonical, verifierNameRecords, verifierDnslinkValues, verifierNameForget, verifierRecordFetch, askOutcome } = createVerifierRequests({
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
  loads: loadsInFlight
})
export { requestHost, verifierCodePartition, verifierMountSpace, verifierContentAddress, verifierNameContentCid, verifierCanonical, verifierNameRecords, verifierDnslinkValues, verifierRecordFetch, verifierNameForget, askOutcome }

/** The id of the site a call serves, named for the profile its page runs in and recorded for `host` (the integration's host, by `hostIdOf`) in one step (`SiteIds.hand`). */
export function verifierSiteId (space: { readonly principal: string, readonly through?: string, readonly origin?: string | undefined, readonly webContentsId?: number | undefined }, host: string): string {
  const profile = space.origin === undefined ? undefined : profileOf(space.origin, space.webContentsId)
  return verifierStore().siteIds.hand(host, { owner: space.principal, ...(space.through === undefined ? {} : { through: space.through }), profile })
}

/** The id a call for `principal` is handed in the shared profile, recorded for no host. Throws when it cannot be named. */
export function verifierSiteIdNamed (principal: string): string {
  return verifierStore().siteIds.idOf(principal)
}

/** Whether some integration was handed an id of the site `origin` that no Delete has ended: the Delete question offers to keep the id only then. False when the file of ids cannot be used. */
export function siteIdHandedFor (origin: string): boolean {
  return verifierStore().siteIds.handedFor(origin)
}

/** Every id each principal has had, recorded for `host`: for the one-time move of what an earlier build kept under the scope of a principal (`SiteIds.handEvery`). */
export function verifierSiteIdsOf (principals: readonly string[], host: string): string[][] {
  return verifierStore().siteIds.handEvery(host, principals)
}

/**
 * What the integration hosts need of the ids of sites: the ids a Delete or a removal ended that each host is owed (told by the sender of every retirement, beside the stamps), the removal of an integration as a host,
 * which is owed none, and the removal of an integration as a caller, which ends the id of its own calls.
 */
export const hostedSiteIds: EndedIds & Pick<SiteIds, 'released' | 'endOwn'> = {
  owed: (host) => verifierStore().siteIds.owedTo(host),
  hosts: () => verifierStore().siteIds.hostsOwed(),
  settled: (host, ids) => { verifierStore().siteIds.settled(host, ids) },
  onEnded: (listener) => { verifierStore().siteIds.onEnded = listener },
  released: (hosts) => { verifierStore().siteIds.released(hosts) },
  endOwn: (principal) => { verifierStore().siteIds.endOwn(principal) }
}

/** What Delete and the removal of a profile's storage forget of what code kept: the partitions it kept in are named anew. */
const kept = createKeptInTheNode({ partitions: () => verifierStore().codePartitions, asleep: (stamps) => retiredSpaces.asleep(stamps) })
export const { principalsKeepingFor, forgetCodeFiles, forgetCodeFilesForDelete, forgetKeptFilesInProfile, retirementsOf: codeRetirementsOf } = kept

/** The verifier host's process while it runs, for the popup's memory and uptime rows. */
export function verifierProcessInfo (): ProcessInfo | undefined { return supervisor?.processInfo() }

/** The light client's state in words, for the Settings section and the site-info popover. */
export const verifierView = createVerifierView()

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
  beforeReady: () => {
    setLaunchRules(app)
    app.on('session-created', (target) => { installCertificateCheck(target, sessionHooks) })
  },
  afterReady: (ctx) => {
    routesOf = () => ctx.routes
    // Before the host starts and takes its ports: a port chosen from here on is one no installed integration's declaration holds for its page, while the quiet band has one (`ctx.broker` is read when a port is chosen, never here).
    skipDeclaredPorts(() => declaredListensOf(ctx))
    followFound() // the host never looks up a name under a domain found for a proxy: the record opens before this subsystem, and a host starts after it
    retiredSpaces.writeAhead(ctx.privateSession ? undefined : join(verifierStore().directory, RETIRED_EARLY_FILE))
    choices = new LoadChoicesStore(ctx.privateSession ? null : join(app.getPath('userData'), 'verifier', 'load-choices.json'), rowKnownIn(ctx.integrations))
    // Whatever the change, from the popover or not: a worker the old source registered must not outlive the choice of another.
    const workers = createChoiceWorkers(websiteSessions, guardsWorkerScripts, { take: takeUncheckedAnswer, restore: noteUncheckedAnswer })
    choiceWorkers = workers
    choices.onChange((origin) => { if (origin !== null) workers.drop(origin) })
    hostAsks.standardsFrom(() => ctx.standards)
    hostAsks.integrationsFrom(() => ctx.integrations, () => ctx.integrationInstall?.packageNames)
    ADDRESSES.learnSchemes((name) => verifierStore().nameScheme(name))
    installCertificateCheck(session.defaultSession, sessionHooks)
    // The shared session and each session of its own a website gets: any of them can load a `.eth` page.
    forEachWebsiteSession((target) => { installPartitionStamp(target, stampedChoiceOf, sessionHooks.askRouteOf); installShellAnswerWatch(target, sessionHooks.askRouteOf); installWorkerScriptGuard(target, sessionHooks.askRouteOf); installFileFailureWatch(target); installDocumentLoadWatch(target, sessionHooks.askRouteOf); installListeningGate(target, sessionHooks); installSharedCookieGuard(target); watchOpenRequests(target, sessionHooks.askRouteOf) })
    pageLoads.watch(app)
    const host = new HostSupervisor({
      fork: hostForker({ module: join(__dirname, 'verifier-host.js'), serviceName: 'Orivon verifier', prefix: '[verifier]', unlimited: process.env['ORIVON_VERIFIER_LOG'] === '1', ...HOST_LOGIN_FORK }),
      config: async () => {
        toldTunnels = tunnelsSignature(tunnelRows())
        return await buildHostConfig(hostConfigInputs)
      },
      events: stoppingLoads({
        starting: () => {
          resetFirstContacts()
          hostAsks.hostStarting()
          hostAsleep = false
          listeningGate.starting()
          changed()
        },
        idle: () => {
          pageLoads.hostLost()
          resetFirstContacts()
          fingerprint = undefined
          hostDown = undefined
          hostAsks.hostGone()
          hostAsleep = true
          for (const node of eachLocalNode()) node.verifierIdle()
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
        down: (reason, restarting) => {
          pageLoads.hostLost()
          fingerprint = undefined
          hostAsks.hostGone()
          hostAsleep = false
          hostDown = reason
          noteVerifierListening(false)
          // A host forked again on its backoff is waited for, as one starting is; one that stays down is not.
          if (restarting) listeningGate.starting()
          else listeningGate.down()
          console.error(`[verifier] ${reason}`)
          changed()
        },
        ...hostKeeps({ store: verifierStore }),
        ...loadProgressEvents(() => ctx.integrations?.entries() ?? []),
        ...hostAsks.events((reply) => { host.send(reply) }),
        sourceHeld: (notice) => { uncheckedSource?.held(notice).catch((error: unknown) => { console.error('[verifier] could not ask about a held source:', error) }) },
        relay: (message) => { responder.receive(message) },
        servesApplied: noteServesApplied,
        abandoned: () => { responder.abortAll() }
      })
    })
    supervisor = host
    retryWhenPossible({ host })
    const responder = serveShell(host)
    followLocalNodes((name, node) => followNode(node, host, changed, { name, reads: localNodeReads(name) }))
    const lifecycle = new HostLifecycle({
      start: () => { host.start() },
      idle: () => { host.idle() },
      tabShowsVerifiedOrigin: () => tabsOnVerifiedOrigin(),
      held: answeringRequests,
      startDelayMs: verifierStartDelayMs
    })
    startHost = () => {
      lifecycle.request()
    }
    provideVerifierAccess({
      // Read at each use: `configureVerifier` sets them after this subsystem starts.
      warm: createWarmFor({ protocolRows: () => warmRows.protocolRows?.() ?? [], providerOf: (...asked) => warmRows.providerOf?.(...asked), routesOf: () => routesOf(), resolverOf: hostAsks.nameResolvers.firstFor, standards: () => ctx.standards, host: () => ctx.integrationHost, nameScheme: (name) => verifierStore().nameScheme(name), loadOrder: hostLoadOrder }),
      start: () => { startHost() },
      ready: async () => { await listeningGate.whenSettled() },
      // A name is served while a name resolver that is on, and can be asked, stands for its group above the engine row.
      servesName: (name) => isDevEthName(name) || ethTestSeam()?.fixtures[name] !== undefined || hostAsks.nameResolvers.serves(name)
    })
    exposeVerifierStart(() => { startHost() }, () => { host.idle() })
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
