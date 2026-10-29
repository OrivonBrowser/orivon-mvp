// Registers the verifier: the resolver rules sending every host a protocol
// serves (a `.eth` name, an `ipfs://` address) to its loopback port, the
// certificate check on every session, and the host process, started by the
// first request that needs it (or an address typed that names one) and put to
// sleep once nothing has needed it for a while. Not critical: without it
// every such load fails closed and nothing else changes.

import { join } from 'node:path'
import { app, session, utilityProcess } from 'electron'
import type { Subsystem } from '../registry.js'
import { devEthNames, isDevEthName } from '../dev/eth-resolver.js'
import type { EndpointSource, GatherSource, HostLoadChoice, LightClientState, LoadChoice, NodeNotice } from '../../protocols/verifier-host/protocol.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { DEFAULT_LOAD_ORDER, isRowId } from '../../protocols/resolution/load-order.js'
import type { InstalledRows, LoadRow } from '../../protocols/resolution/load-order.js'
import type { RecordType } from '../../protocols/resolution/records.js'
import { PARTITION_HEADER, ROUTE_HEADER } from '../../loader/fetch/content-root.js'
import { installFileFailureWatch, installPartitionStamp } from './partition-stamp.js'
import { forEachWebsiteSession, websiteSessions } from '../sessions/website-sessions.js'
import { createVerifierRequests } from './verifier-requests.js'
import { createCodeFilesForgetter, createOriginProfileForgetter } from './code-partitions.js'
import { hostFieldsOf, LoadChoicesStore } from './load-choices.js'
import { createChoiceWorkers } from './choice-workers.js'
import type { ChoiceWorkers } from './choice-workers.js'
import { CheckpointRenewal } from './checkpoint-renewal.js'
import { HostSupervisor } from './host-supervisor.js'
import { createUncheckedSource } from './unchecked-source.js'
import type { Reloadable, UncheckedSource, UncheckedSourceDeps } from './unchecked-source.js'
import { TrafficLedger } from './traffic-ledger.js'
import type { ProcessInfo } from './process-supervisor.js'
import { loopbackPort } from './loopback-port.js'
import { composeResolverRules } from './resolver-rules.js'
import { ListeningGate } from './listening-gate.js'
import { resetFirstContacts } from './first-contact-sessions.js'
import { announceNameSchemeChange } from './name-scheme-events.js'
import { ethTestSeam, exposeVerifierStart, noteVerifierListening, verifierStartDelayMs } from './test-seam.js'
import { VerifierStore } from './verifier-store.js'
import { lightClientLog } from './status-view.js'
import { EthServersSource } from './eth-servers-source.js'
import type { EthServers } from './eth-servers.js'
import { createVerifierView } from './verifier-view.js'
import { HostLifecycle } from './host-lifecycle.js'
import { installedSources, isLoadableRow } from './installed-sources.js'
import { installCertificateCheck, installListeningGate } from './session-hooks.js'
import type { SessionHookInputs } from './session-hooks.js'
import { createSiteEvidence } from './site-evidence.js'
import { createCodeWaits } from './code-waits.js'
import { createGatherAnswerer } from './gather-answerer.js'
import type { GatherSourceFacts } from './gather-answerer.js'
import { buildHostConfig, effectiveLoadOrder } from './host-config.js'
import type { HostConfigInputs } from './host-config.js'
import { createSiteDataHold } from './site-data-hold.js'
import type { SiteDataHold } from './site-data-hold.js'
import { createStampedChoice } from './stamped-choice.js'
import { anyTabOnVerifiedOrigin } from './tab-on-verified-origin.js'
import type { TabsOfWindow } from './tab-on-verified-origin.js'
import { provideVerifierAccess } from './verifier-access.js'
import { configureSwarmNode, swarmNode } from './swarm-node-subsystem.js'
import { configureIpfsNode, ipfsNode } from './ipfs-node-subsystem.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'
import { IPFS_NODE_IDENTITY } from '../../protocols/ipfs-node/protocol.js'
import { SWARM_NODE_IDENTITY } from '../../protocols/swarm-node/protocol.js'
import type { RouteService } from '../route/route-service.js'
import type { StandardsService } from '../standards/standards-service.js'
import { configureNodeRoute } from './node-route.js'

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
/** The waits on a code the host reported, recorded in the call tracker; read through the standards service once it exists. */
let standardsOf: () => StandardsService | undefined = () => undefined
const codeWaits = createCodeWaits({ tracker: () => standardsOf()?.tracker, waitWords: (code) => standardsOf()?.view.lookup(code)?.waitWords })
/** The installed source behind a row of the load order that runs as a page; none until the registry says. */
let gatherSourceOf: (row: string) => GatherSourceFacts | undefined = () => undefined
/** Which host the calls to sources are for: a mount of one host is read by no other. */
let hostGeneration = 0
const gathers = createGatherAnswerer({
  call: async (principal, code, fn, args, options) => {
    const standards = standardsOf()
    if (standards === undefined) throw Object.assign(new Error('the standards have not started'), { code: 'unavailable' })
    return await standards.router.callInternal(principal, code, fn, args, options)
  },
  sourceOf: (row) => gatherSourceOf(row)
})
/** The nodes the host may ask for, by name. */
const NODES: ReadonlyMap<string, LocalNodeSubsystem> = new Map([[SWARM_NODE_IDENTITY.name, swarmNode], [IPFS_NODE_IDENTITY.name, ipfsNode]])
/** The node asks being answered, which later asks for the same node share. */
const asking = new Map<string, Promise<unknown>>()
/** No host process runs and nothing failed: it has not been needed yet, or it slept after going unused. */
let hostAsleep = true
const listeningGate = new ListeningGate(LISTEN_WAIT_MS)
/** Asks for the host: starts it if it is not running and restarts its idle wait. */
let startHost: () => void = () => {}
/** Whether any open tab shows an origin the verifier serves; set once the shell's windows exist. */
let tabsOnVerifiedOrigin: () => boolean = () => false
const listeners = new Set<() => void>()
/** Whether the person has the light client on. Set once the settings are read; until then it is on. */
let enabledByPerson: () => boolean = () => true
/** The person's load order, and whether the node may ask a lookup service. Read at each host start, so a change reaches the next. Until the settings are read, the defaults. */
let loadOrderChoice: () => readonly LoadRow[] = () => DEFAULT_LOAD_ORDER
let ipfsLookupServiceChoice: () => boolean = () => true
/** Whether the IPFS node row was Off when the order was last read: a flip is what starts or stops the node. */
let nodeRowWasOff = false
/** The Ethereum servers the light client asks: Orivon's, or the person's. Read at each host start and each time a view is drawn. */
const ethServers = new EthServersSource()
/** Puts the host to sleep so that its next request rebuilds its config. Set once the host exists. */
let idleHost: () => void = () => {}
/** The routes, published after this subsystem starts: read when the host's config is built. */
let routesOf: () => RouteService | undefined = () => undefined

/**
 * The browser-wide tunnel setting changed: the host's direct routes and its fetch are decided when it starts (whether a proxy
 * applies is read once, and the front it signs in to is part of its config), so it sleeps and its next request rebuilds them.
 * The local nodes stop with it. Also called when "Use tunnel to run network nodes" flips: they start on the other path.
 */
export function tunnelDefaultChanged (): void {
  idleHost()
  // Also when the host was not running: a node started for an earlier ask keeps dialling until it is stopped.
  for (const node of NODES.values()) node.verifierIdle()
  changed()
}

/** Lets the person's setting, and not only the environment, switch the light client off. Read each time the host builds its config and each time a view is drawn, so a change reaches the next start; `lightClientSettingChanged` makes that next start now. */
export function configureVerifier (options: { lightClientEnabled: () => boolean, windows: () => readonly TabsOfWindow[], servedFromCache: (origin: string) => boolean, siteKeepsData?: (origin: string) => Promise<boolean>, loadOrder?: () => readonly LoadRow[], endpointSources?: () => readonly EndpointSource[], gatherSources?: () => readonly GatherSource[], gatherSourceOf?: (row: string) => GatherSourceFacts | undefined, installedRows?: () => InstalledRows, ipfsLookupService?: () => boolean, swarmNodeEnabled?: () => boolean, nodesFollowTunnel?: () => boolean, ethServers?: () => EthServers }): void {
  if (options.nodesFollowTunnel !== undefined) configureNodeRoute({ followTunnel: options.nodesFollowTunnel, nodesTunnel: () => routesOf()?.defaultKind() ?? 'nym' })
  if (options.loadOrder !== undefined) loadOrderChoice = options.loadOrder
  installedSources.configure(options)
  if (options.gatherSourceOf !== undefined) gatherSourceOf = options.gatherSourceOf
  if (options.siteKeepsData !== undefined) siteData = createSiteDataHold({ probe: options.siteKeepsData })
  nodeRowWasOff = rowMode('ipfs-node') === 'off'
  if (options.ipfsLookupService !== undefined) ipfsLookupServiceChoice = options.ipfsLookupService
  configureIpfsNode({ lookupService: () => ipfsLookupServiceChoice(), readFromNode: () => rowMode('ipfs-node') !== 'off', gatewaysOn: () => rowMode('ipfs-gateways') === 'on' })
  if (options.swarmNodeEnabled !== undefined) configureSwarmNode({ enabled: options.swarmNodeEnabled })
  if (options.ethServers !== undefined) ethServers.configure(options.ethServers)
  enabledByPerson = options.lightClientEnabled
  tabsOnVerifiedOrigin = () => anyTabOnVerifiedOrigin(options.windows(), options.servedFromCache)
}

/** The record an installed app was installed from, read from the loader's pins; none until the loader exists. */
let pinnedRecordChoice: (origin: string) => Promise<RecordType | undefined> = async () => undefined

/**
 * Tells the verifier which record each installed app came from. A mount of the name of an app that has a pin (an update check, the
 * apply of an offer) then follows that record and no other. Set once, by the loader's subsystem, which owns the pins.
 */
export function configurePinnedRecord (pinnedRecordOf: (origin: string) => Promise<RecordType | undefined>): void {
  pinnedRecordChoice = pinnedRecordOf
}

/** The order the host loads by: the person's, with a test seam's conversion applied, so the config, a later message and the view read the same rows. */
const hostLoadOrder = (): readonly LoadRow[] => effectiveLoadOrder(loadOrderChoice(), ethTestSeam())

/** The order the host loads by now, for the site-info page that offers the rows. */
export const loadOrderInUse = hostLoadOrder

const rowMode = (id: string): LoadRow['mode'] | undefined => loadOrderChoice().find((row) => row.id === id)?.mode

/**
 * The load order changed (the registry's data-gathering rows): applied at once. Whether the IPFS node row is Off decides the host's config and whether
 * the node may run, so a flip of it is the source change below. A source that loads by asking a server is built into the host when it starts, so
 * one added, removed or repointed sleeps it. Any other change reaches a running host as the new order, and the node's own reason (it names the gateways row) is drawn again while the node row is Off.
 */
export function loadOrderChanged (): void {
  const nodeRowOff = rowMode('ipfs-node') === 'off'
  const flipped = nodeRowOff !== nodeRowWasOff
  nodeRowWasOff = nodeRowOff
  if (flipped) {
    ipfsSettingsChanged('source')
    return
  }
  if (nodeRowOff) ipfsNode.reconsider()
  if (installedSources.changed()) idleHost()
  else supervisor?.send({ type: 'load-order', order: hostLoadOrder() })
  changed()
}

/**
 * The person changed an IPFS setting: applied at once. The source decides the host's config, so the host sleeps and its
 * next request rebuilds it. The lookup service only decides the node's arguments, so only the node stops, and the
 * light client, the mounted sites and the Swarm node are left alone; the node's next start has the new arguments, and
 * a running host is told whether a name service may be asked for an IPNS record.
 */
export function ipfsSettingsChanged (setting: 'source' | 'lookupService'): void {
  // The node's controller reads its switch again: a node that must not run is stopped and says why, as the Swarm node does.
  if (setting === 'source') ipfsNode.reconsider()
  ipfsNode.verifierIdle()
  if (setting === 'source') idleHost()
  // A running host asks a name service for an IPNS record only while the lookup service is allowed.
  else supervisor?.send({ type: 'ipfs-lookup', allowed: ipfsLookupServiceChoice() })
  changed()
}

/**
 * The person switched the light client on or off: applied at once. The host builds its config when it starts, so it sleeps
 * and its next request rebuilds it with the new choice. A host that sleeps stops the IPFS and Swarm nodes with it, as it
 * does after ten idle minutes: each starts again at the next ask. A `.eth` page open now says why it cannot load until the
 * light client is on again.
 */
export function lightClientSettingChanged (): void {
  idleHost()
  changed()
}

/** The person changed which Ethereum servers are asked, or an address in their list: applied at once, when the servers asked are not the same ones. A host started with the light client off holds no servers, so it keeps running (and the nodes it carries with it). */
export function ethServersChanged (): void {
  if (!ethServers.changed()) return
  if (lightClientSwitchedOff()) changed()
  else lightClientSettingChanged()
}

/**
 * The person switched the Swarm node on or off: applied at once. The node's controller reads its switch again (a node that
 * must not run is stopped and says why), and the host sleeps, so nothing it mounted from Swarm outlives a switch-off and its
 * next start asks the node again.
 */
export function swarmSettingChanged (): void {
  swarmNode.reconsider()
  idleHost()
  changed()
}

/**
 * Clearing cached data or all history: the IPFS node stops and its block store is deleted, and the salt its partition
 * keys are made with is replaced, so nothing it kept about the sites visited can be read back or asked for.
 */
export async function forgetIpfsNodeData (): Promise<void> {
  await ipfsNode.forget()
  verifierStore().rotatePartitionSalt()
  // The host holds the old salt from its start; its next request rebuilds its config with the new one.
  idleHost()
}

/** Whether this run was started with the light client forced off from outside (`ORIVON_ETH_LIGHT_CLIENT=off`): no setting changes that. */
export const lightClientForcedOff = (): boolean => process.env['ORIVON_ETH_LIGHT_CLIENT'] === 'off'

const lightClientSwitchedOff = (): boolean => lightClientForcedOff() || !enabledByPerson()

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

/** Which sites a load from a source nothing can check is held for; set once the broker exists, until when none is. */
let uncheckedSource: UncheckedSource | undefined

/**
 * Hands the verifier what it needs to hold a site that holds a broad grant not yet confirmed for a server's files, and to ask the
 * person about it. Called once the broker and the windows exist, which is after this subsystem has started.
 */
export function configureUncheckedSource<Tab extends Reloadable> (deps: Omit<UncheckedSourceDeps<Tab>, 'choices'>): void {
  uncheckedSource = createUncheckedSource({ ...deps, choices: loadChoices() })
}

/** What the sites keep in this browser, read while the plain http row is On; none until the reader exists. */
let siteData: SiteDataHold | undefined
const { choiceOf, stampedChoiceOf } = createStampedChoice({
  chosen: (origin) => loadChoices().get(origin),
  held: (origin) => uncheckedSource?.holds(origin) ?? [],
  httpRowOn: () => hostLoadOrder().some((row) => row.id === 'http' && row.mode === 'on'),
  siteData: () => siteData
})

/** The choice of the site at `origin`, as a request to the host carries it; none before the store exists. */
const choiceFieldsOf = (origin: string): HostLoadChoice => choices === undefined ? {} : hostFieldsOf(choiceOf(origin))

function verifierStore (): VerifierStore {
  store ??= new VerifierStore(join(app.getPath('userData'), 'verifier'))
  return store
}

const renewal = new CheckpointRenewal({ store: verifierStore, switchedOff: () => lightClientSwitchedOff(), changed: () => { changed() }, hostRunning: () => !hostAsleep, restartHost: () => { idleHost(); startHost() }, consensus: () => ethServers.consensus() })

const sessionHooks: SessionHookInputs = { fingerprint: () => fingerprint, hostDown: () => hostDown, hostAsleep: () => hostAsleep, startHost: () => { startHost() }, listeningGate }

const hostConfigInputs: HostConfigInputs = {
  loadOrder: () => loadOrderChoice(),
  installedSources,
  ipfsLookupServiceChoice: () => ipfsLookupServiceChoice(),
  routesOf: () => routesOf(),
  renewal,
  ethServers,
  store: verifierStore,
  listeningGate,
  lightClientSwitchedOff,
  throughTunnel: (through) => { hostThroughTunnel = through }
}

const { routeOf, siteProvenance, verifierNameEvidence } = createSiteEvidence({ supervisor: () => supervisor, routesOf: () => routesOf(), choiceOf: choiceFieldsOf, summary: () => verifierView().summary, installedRows: installedSources.rows })
export { siteProvenance, verifierNameEvidence }

const { requestHost, verifierContentAddress, verifierEthContentCid, verifierEthRpc, verifierNameRecords, verifierIpfsGet, verifierIpfsAdd, verifierIpfsPin, verifierIpfsPins, verifierIpfsPinsIn, verifierIpfsUnpinIn, verifierSwarmGet } = createVerifierRequests({
  startHost: () => { startHost() },
  listeningGate,
  supervisor: () => supervisor,
  routeOf: (origin) => routeOf(origin),
  choiceOf: choiceFieldsOf,
  profileOf: (origin) => routesOf()?.hub.profileFor(origin),
  pinnedRecordOf: async (origin) => await pinnedRecordChoice(origin),
  throughTunnel: () => hostThroughTunnel,
  generationOf: (principal, profile) => verifierStore().codePartitions.generationOf(principal, profile),
  noteKept: (principal) => { verifierStore().codePartitions.noteKept(principal) }
})
export { requestHost, verifierContentAddress, verifierEthContentCid, verifierEthRpc, verifierNameRecords, verifierIpfsGet, verifierIpfsAdd, verifierIpfsPin, verifierIpfsPins, verifierSwarmGet }

/** The principals of the site at `origin` whose files in the IPFS node Delete forgets: the site's own, and each integration of it that asked the node to keep something. */
export const principalsKeepingFor = (origin: string): string[] => verifierStore().codePartitions.principalsOf(origin)

/** What Delete and the removal of a profile's storage let go of in the IPFS node: every partition of a principal, and one profile of a site; each throws when something may remain. */
const keptInTheNode = { partitions: () => verifierStore().codePartitions, pins: verifierIpfsPinsIn, unpin: verifierIpfsUnpinIn }
export const forgetCodeFiles = createCodeFilesForgetter(keptInTheNode)
export const forgetKeptFilesInProfile = createOriginProfileForgetter(keptInTheNode)

/** What the verifier host has read from each local node this session (`traffic-ledger.ts`): reads in flight now, and bytes in all, those of earlier hosts included. */
const ledger = new TrafficLedger(new Set(NODES.keys()))

export function nodeTraffic (node: string): { readonly active: number, readonly bytes: number } {
  return ledger.read(node)
}

/** The verifier host's process while it runs, for the popup's memory and uptime rows. */
export function verifierProcessInfo (): ProcessInfo | undefined {
  return supervisor?.processInfo()
}

/** The light client's state in words, for the Settings section and the site-info popover. */
export const verifierView = createVerifierView({ lightClient: () => lightClient, renewal, ethServers, hostAsleep: () => hostAsleep, hostDown: () => hostDown, switchedOff: lightClientSwitchedOff, loadOrder: hostLoadOrder, ipfsLookupService: () => ipfsLookupServiceChoice() })

/** Called whenever what verifierView() says may have changed; returns the unsubscribe. */
export function onVerifierChange (listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Clearing browsing data: the names this install has visited are forgotten, and open tabs draw their addresses again. */
export async function forgetNameSchemes (): Promise<void> {
  await verifierStore().forgetNameSchemes()
  announceNameSchemeChange()
}

export const verifierSubsystem: Subsystem = {
  name: 'verifier',
  beforeReady: () => {
    const dev = devEthNames()
    const existing = app.commandLine.getSwitchValue('host-resolver-rules')
    app.commandLine.appendSwitch('host-resolver-rules', composeResolverRules({ devClauses: dev.rules, port: loopbackPort(), suffixes: BUILTIN_ADDRESSES.routedSuffixes(), existing }))
    if (dev.secureOrigins !== '') app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', dev.secureOrigins)
    app.on('session-created', (target) => { installCertificateCheck(target, sessionHooks) })
  },
  afterReady: (ctx) => {
    routesOf = () => ctx.routes
    // A site's chosen source must be a row of the registry's load order, and not one Orivon turned off; until the registry is there, any row the table can spell.
    const rowKnown = (row: string): boolean => ctx.integrations === undefined ? isRowId(row) : isLoadableRow(ctx.integrations.entries(), ctx.integrations.revocationOf, row)
    choices = new LoadChoicesStore(ctx.privateSession ? null : join(app.getPath('userData'), 'verifier', 'load-choices.json'), rowKnown)
    // Whatever the change, from the popover or not: a worker the old source registered must not outlive the choice of another.
    const workers = createChoiceWorkers(websiteSessions)
    choiceWorkers = workers
    choices.onChange((origin) => { if (origin !== null) workers.drop(origin) })
    standardsOf = () => ctx.standards
    BUILTIN_ADDRESSES.learnSchemes((name) => verifierStore().nameScheme(name))
    installCertificateCheck(session.defaultSession, sessionHooks)
    // The shared session and each session of its own a website gets: any of them can load a `.eth` page.
    forEachWebsiteSession((target, tunnel) => { installPartitionStamp(target, tunnel, stampedChoiceOf); installFileFailureWatch(target); installListeningGate(target, sessionHooks) })
    const host = new HostSupervisor({
      fork: () => utilityProcess.fork(join(__dirname, 'verifier-host.js'), [], { serviceName: 'Orivon verifier' }),
      config: async () => await buildHostConfig(hostConfigInputs),
      events: {
        starting: () => {
          resetFirstContacts()
          ledger.open()
          hostGeneration++
          gathers.forget()
          hostAsleep = false
          listeningGate.starting()
          changed()
        },
        idle: () => {
          resetFirstContacts()
          ledger.fold()
          fingerprint = undefined
          hostDown = undefined
          codeWaits.clear()
          gathers.forget()
          hostAsleep = true
          lightClient = { state: 'off' }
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
          listeningGate.listening()
          changed()
        },
        down: (reason) => {
          ledger.fold()
          fingerprint = undefined
          codeWaits.clear()
          gathers.forget()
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
        checkpoint: (root, timestamp) => {
          try {
            verifierStore().saveCheckpoint({ root, timestamp }, Math.floor(Date.now() / 1000))
          } catch (error) {
            // A full or read-only profile: the checkpoint is fetched again by a later run.
            console.error('[verifier] could not keep the new checkpoint:', error)
          }
          renewal.choose()
          changed()
        },
        ipnsSequence: (key, sequence) => { verifierStore().saveIpnsSequence(key, sequence) },
        swarmFeedIndex: (feed, index) => { verifierStore().saveSwarmFeedIndex(feed, index) },
        nameScheme: (name, scheme) => {
          if (verifierStore().recordNameScheme(name, scheme)) announceNameSchemeChange()
        },
        nodeTraffic: (name, active, bytes) => { ledger.record(name, active, bytes) },
        codeWait: (wait) => { codeWaits.note(wait) },
        gatherCall: (message) => {
          const generation = hostGeneration
          void gathers.answer(message, generation).then((answer) => {
            // A host that was replaced while the source was answering is told nothing: its calls were stopped with it.
            if (generation !== hostGeneration) return
            host.send(answer.ok ? { type: 'gather-reply', id: message.id, ok: true, value: answer.value } : { type: 'gather-reply', id: message.id, ok: false, code: answer.code })
          })
        },
        gatherCancel: (id) => { gathers.cancel(id) },
        sourceHeld: (notice) => {
          uncheckedSource?.held(notice).catch((error: unknown) => { console.error('[verifier] could not ask about a held source:', error) })
        },
        nodeWanted: (name) => {
          const node = NODES.get(name)
          if (node === undefined) return
          // Asks that arrive while one is being answered share its answer, each told it: the host asks on every mount and every few seconds of reading.
          let pending = asking.get(name)
          if (pending === undefined) {
            pending = node.ensure().finally(() => { asking.delete(name) })
            asking.set(name, pending)
          }
          pending.then(() => { tellHost(name, node) }, (error: unknown) => { console.error(`[verifier] could not ask for the ${name}:`, error) })
        }
      }
    })
    supervisor = host
    idleHost = () => { host.idle() }
    /** Tells the host what a node is doing; it holds a mount that reads from the node on the answer. */
    function tellHost (name: string, node: LocalNodeSubsystem): void {
      const state = node.state()
      const notice: NodeNotice = { type: 'node', node: name, state: state.state, ...(state.state === 'off' && state.reason !== undefined && { reason: state.reason }), ...(state.state === 'failed' && { reason: state.reason }) }
      host.send(notice)
    }
    for (const [name, node] of NODES) {
      node.onChange(() => {
        tellHost(name, node)
        changed()
      })
      // The host holds the node's endpoint from its start: with the port renewed, it starts afresh (its next request forks it with the new one).
      node.onEndpointChange(() => { host.idle() })
    }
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
      servesName: (name) => isDevEthName(name) || ethTestSeam()?.fixtures[name] !== undefined || renewal.canStart()
    })
    exposeVerifierStart(() => { startHost() }, () => { host.idle() })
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
