// The IPFS node's hidden page: it holds the node's API port, and runs the node's component at the first connection (`lifecycle.ts`), on the browser's sockets under
// the grants its declaration asks for and on files it keeps in its own storage. It provides the read group (`get`, `stat`, and in `IPFS_0_3` the names that change, a block, the providers of a content id and
// the signed record of a name) and the store group (`add`, `pin`, `unpin`, `pins` and the three steps of an import) of `IPFS_0_1`, `IPFS_0_2` and `IPFS_0_3`, over the verifying reader on the node's own endpoint, and lets go of what a retired space kept when the browser says so. The component's routing is
// the person's lookup-service switch as its own settings say it at each start, and the component is started again when the switch is turned while it runs (`routing-choice.ts`).
import { socketNetOf } from 'orivon-shim/wasi-p2/addresses.js'
import { featureOptions } from './protocol.js'
import type { FromNode } from '../../../protocols/local-node/protocol.js'
import { NODE_API_PORT, NODE_ENDPOINT, STORAGE_WORKER_PATH } from './declaration.js'
import { emptyStore } from './clear-store.js'
import { durableLists } from './durable-list.js'
import { PENDING_SITES, createForget, createSiteForget, PENDING_FORGETS, siteForgetHandler, storeEmptiedAfter, takeEndedIds } from './forget.js'
import { KEPT_COPIES, createKeptCopies } from './kept-copies.js'
import { KEPT_SPACES, createKeptSpaces } from './kept-spaces.js'
import { ImportBook } from './imports.js'
import { createKeeps } from './keep.js'
import { createNodeLifecycle } from './lifecycle.js'
import type { NodeRun } from './lifecycle.js'
import { createNamedReads } from './named-reads.js'
import { heldPortFetch } from './node-port.js'
import { createNodeReader, createReadBackReader } from './node-reader.js'
import { createAnnounced } from './announce.js'
import { createPublishNotes } from './publish-notes.js'
import { CALLS_AT_ONCE, createProvided } from './provided.js'
import { createPublishOps } from './publish.js'
import { KEPT_NAMES, createSiteNames } from './site-names.js'
import { siteLetGo, withdrawnUnder } from './let-go.js'
import { MountGate, createReads } from './read.js'
import { storedSequences } from '../integration/sequences.js'
import { createRoutingChoice } from './routing-choice.js'
import { createStartSettings } from './start-settings.js'
import { createPageClock } from '../../../protocols/local-node/clock-lead.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../lookup-service-offer.js'
import { SETTINGS_CHANNEL } from '../node-settings-channel.js'
import { answerSettings } from './settings-answer.js'
import { createNodeSettingsStore } from './settings.js'
import { instantiateFromOrigin, keptComponent, prepareComponent } from '../../../protocols/local-node/component-source.js'
import { LOCAL_NODE_BLOCK_RETRY } from '../library/gatherer.js'
import { ipfsTestFrom } from '../integration/test-seam.js'
import { PAGE_SOURCE, packedReader } from './packed.js'
import { startTable } from './start-table.js'
import type { StartTable } from './start-table.js'
import { heldNetOf } from './net-guard.js'
import type { Host } from './net-guard.js'
import { NODE_PINS } from './pins.js'
import { KEY_SECRET_NAME } from './import-offered.js'
import { heldBefore, keepHolds, takeEarlierHolds } from './holds.js'
import { importWhenReady } from './import-when-ready.js'
import { nodeMayStart } from '../../../integrations/offer-wait.js'
import { sealedSecretStore, startSecretOf } from './secret.js'
import { COMPONENT_NAME, startPageNode } from './start.js'
import { askStartQuestions } from './start-options.js'
import { NEW_STORE_WORDS, NO_STORE_WORDS } from './store-recovery.js'
import type { StoreUse } from './store-recovery.js'
import { extraRootsOf } from './extra-roots.js'
import { createOpenPortChoice } from './open-port-choice.js'
import { createPunchPort } from './punch-port.js'
import { createPublishPort } from './publish-port.js'
import { createReporter } from './report.js'
import { createReachWatch } from './reach-watch.js'
import type { NodeReach } from './reach.js'
import { createToldOfPublishing } from './told.js'
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import { portStoreIn } from './publish-port-store.js'
import { routerMapper } from './router-port.js'
import { createPageFs } from './storage/page-fs.js'
import { remoteBackend } from './storage/rpc.js'

/** Without a connection for this long the component is stopped and the memory it holds given back. */
const IDLE_MS = 10 * 60 * 1000

const heldNet = heldNetOf((window as unknown as { orivonIntegration?: Host }).orivonIntegration)
if (heldNet.ok) run(heldNet.host, heldNet.net)
else console.error(`[ipfs-node] ${heldNet.words}`)

/** The run of a stand-in node that is always up: it ends when the page stops it. */
function standInRun (): NodeRun {
  let end: (code: number) => void = () => {}
  return { finished: new Promise<number>((resolve) => { end = resolve }), stop: () => { end(0) } }
}

function run (host: Host, net: NonNullable<Host['net']>): void {
  const worker = new Worker(STORAGE_WORKER_PATH, { name: 'orivon-ipfs-storage' })
  const fs = createPageFs(remoteBackend(worker))
  // The table of the start under way, which the steps count into and the node's listener ends.
  let table: StartTable | undefined
  const read = packedReader(NODE_PINS.files, PAGE_SOURCE, (step, from, to) => { table?.spent(step, from, to) })
  const options = featureOptions(NODE_PINS.features)
  // Read, checked and compiled at the first start and kept while the page lives, so a node stopped for being idle starts again without compiling.
  const cores = NODE_PINS.files.map((file) => file.name).filter((name) => name.endsWith('.wasm'))
  const component = keptComponent(async () => {
    const prepared = await prepareComponent(read, COMPONENT_NAME, { instantiate: instantiateFromOrigin }, cores)
    const done = performance.now()
    table?.spent('compiled', done - prepared.compileMs, done)
    return prepared
  })
  // What the page must find after a crash is committed to the disk before anything goes on (`durable-list.ts`).
  const lists = durableLists()
  const cipher = sealedSecretStore(lists(KEY_SECRET_NAME), window.localStorage)

  /** What the node says of its start, as the words the person reads of it. */
  function said (message: FromNode): void {
    if (message.type === 'failed') host.condition('node', message.message)
  }

  /** Whether the node that runs has no store, so it is asked to keep nothing. */
  let storeless = false
  /** What the run is over, said where the person reads how the node stands: a store that was damaged once, and one that cannot be used for as long as it cannot. */
  function onStore (use: StoreUse): void {
    table?.running()
    storeless = use === 'none'
    if (use === 'none') host.condition('store', NO_STORE_WORDS, { standing: true })
    else if (use === 'new') host.condition('store', NEW_STORE_WORDS)
    else host.condition('store')
  }

  // The person's earlier choice of opening a port is lent in the offer the page takes before its node starts, and kept in this page's storage.
  const openChoice = createOpenPortChoice({ storage: window.localStorage, log: (line) => { console.log(line) } })
  // The node's settings are this page's own: kept in its storage, answered to the package's page over the channel of the origin, and read here for the routing the component starts with.
  // A switch turned while it runs starts the component again.
  const settings = createNodeSettingsStore(window.localStorage)
  // A value the person changes is told to the browser's side at once, and the router's port follows the switch for announcing.
  const startSettings = createStartSettings(settings.view)
  answerSettings(new BroadcastChannel(SETTINGS_CHANNEL), settings, () => {
    publishing.changed()
    startSettings.changed(async () => { await lifecycle.whileStopped(async () => {}) })
    lifecycle.rearm()
    void reporter.tick()
    void wakeIfHeld()
  })
  const routing = createRoutingChoice({
    ask: async () => ({ status: 200, json: async () => ({ values: { [LOOKUP_SERVICE_VALUE]: settings.view().lookupService ? LOOKUP_ON : LOOKUP_OFF } }) }),
    log: (line) => { console.log(line) }
  })

  // How far this computer's clock is off, as the browser's side lends it: records' ends are judged by it, and the component's wall clock carries the part enough servers agree on.
  const clock = createPageClock(async (path) => await fetch(path))
  void clock.refresh()
  const stopClock = clock.watch()

  // A test build lends the waits that make a suite quick against a node it stands in for the real one: how long after the node starts its answer about being reached counts (`settleMs`), and the wait before the node is asked again (below).
  // A stand-in that is always up is started by the page as the real node is, with everything the start does but the component (`starts`).
  const test = ipfsTestFrom(host as Host & { readonly testValue?: (name: string) => string | undefined })
  const standIn = test?.starts === true
  const lifecycle = createNodeLifecycle({
    net: socketNetOf(net),
    apiPort: NODE_API_PORT,
    idleMs: IDLE_MS,
    released: async () => { await fs.closeOpen() },
    keepAwake: () => (told.holds() && settings.view().keepAnnounced) || standIn,
    condition: (id, words) => { host.condition(id, words) },
    listening: () => {
      const line = table?.listening()
      if (line !== undefined) console.log(line)
    },
    start: async (nodeNet) => {
      const times = table = startTable()
      // The options and the component's files do not depend on each other: both are on their way at once.
      const prepared = standIn ? undefined : component()
      // A refusal of it is said where the start awaits it.
      prepared?.catch(() => {})
      const own = { ...options, ...startSettings.take() }
      const asked = await askStartQuestions({
        base: own,
        secret: async () => await startSecretOf(own, host.secrets, cipher),
        clock: clock.refresh,
        openChoice: openChoice.take,
        // The router is asked for the port before the options are read, and the node starts the way its answer asks (`publish-port.ts`).
        settlePort: publishing.settle,
        routing: routing.take,
        portOptions: publishing.options,
        extraRoots: async () => await extraRootsOf(async (path) => await fetch(path))
      }, times)
      const start = { apiPort: NODE_API_PORT, options: asked.options, ...(asked.secret === undefined ? {} : { secret: asked.secret }) }
      const running = prepared === undefined ? standInRun() : await startPageNode(start, { fs, closeOpen: fs.closeOpen, onStore, warn: (line) => { console.warn(`[orivon][ipfs-node] ${line}`) }, net: nodeNet, read, post: said, component: async () => await prepared, clockLead: clock.nodeLead, extraRoots: asked.extraRoots })
      // A node that starts has forgotten the records it kept for sites: each is put to it again.
      names.nodeReady()
      return running
    }
  })
  const settleMs = test?.settleMs
  // The node's way to be reached: a port on the person's router, asked for under the `tcp.router` grant once the person has said yes to a publish or the node holds something it announces (the page's own word, `told.ts`), and again when the router's answer changes, and the node's start options that follow from the answer. A start again goes through the lifecycle, which starts
  // the component at the next connection.
  const told = createToldOfPublishing()
  // What the node held when it was last asked: a launch starts the node with its port while it did.
  told.hold(heldBefore(window.localStorage))
  const publishing = createPublishPort({
    openPort: openChoice.on,
    announcing: () => settings.view().keepAnnounced,
    held: told.held,
    mapper: routerMapper({ router: host.router, log: (line) => { console.log(line) } }),
    node: { restart: async () => { await lifecycle.whileStopped(async () => {}) }, ensure: async () => {}, recycle: () => { void lifecycle.whileStopped(async () => {}) }, state: () => ({ state: lifecycle.running() ? 'ready' : 'off' }) },
    store: portStoreIn(window.localStorage),
    punch: createPunchPort({ binds: () => true }),
    canPunch: () => NODE_PINS.features.includes('punch'),
    ...(settleMs === undefined ? {} : { settleMs: () => settleMs }),
    log: (line) => { console.log(line) }
  })
  const stopWatching = routing.watch({ running: lifecycle.running, restart: async () => { await lifecycle.whileStopped(async () => {}) } })

  // The page tells the browser's side what it keeps (the settings the main side keeps a copy of) and where the node stands in being reached, and what it counts of its calls and holds.
  const notes = createPublishNotes({ kept: () => names.count(), held: told.holds, copies: () => copies.count() })
  const reporter = createReporter({
    notes,
    settings,
    publishing,
    portChoice: openChoice,
    post: async (body) => (await fetch(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).ok,
    log: (line) => { console.log(line) }
  })
  let stopReporting = (): void => {}
  // While the page holds a root or a name it looks at who can reach the node and states it as the condition `reach`; the node is read through any space that keeps something, since what it says of being reached is the node's.
  const reachNow = async (): Promise<NodeReach | undefined> => {
    if (!lifecycle.running()) return undefined
    const [space] = await kept.all()
    if (space === undefined) return undefined
    const reply = await publishOps.run({ space, op: { op: 'provided' }, deadlineMs: 20_000 })
    return reply.ok && reply.published.op === 'provided' ? { reachable: reply.published.reachable, punch: reply.published.punch } : undefined
  }
  const reachWatch = createReachWatch({
    holds: told.holds,
    announcing: () => settings.view().keepAnnounced,
    relaySet: () => settings.view().publishRelay !== '',
    // The router's way is read as the last ask left it: a grant the person took back is no way to be reached until the next announce asks again (`publishing.recheck`).
    portOpens: () => host.router !== undefined && openChoice.on() && !publishing.denied(),
    mapping: publishing.mapping,
    settled: publishing.settled,
    reachNow,
    fallBack: publishing.punchFailed,
    condition: (id, words, options) => { host.condition(id, words, options) },
    record: (reading) => { notes.reached(reading) },
    log: (line) => { console.log(line) }
  })
  let stopReaching = (): void => {}
  // Resolves once the port was taken or will not be: what is asked of the node waits for it (`node-port.ts`).
  let portTried = (): void => {}
  const tried = new Promise<void>((resolve) => { portTried = resolve })
  // An earlier node's files, when the browser lends them, are copied in before the node ever runs on this storage. While the browser has an earlier node it cannot lend
  // yet the page waits and asks again; the node then starts only when the earlier node was carried or there is none, and the browser, which was told how the copy ended, is
  // the one that says so on the report. After a carry that failed the node stays down and the port is not held (the condition says why), so no identity is made beside an
  // earlier one still owed; the next start asks again.
  const held = importWhenReady({
    fetch: async (input, init) => await fetch(input, init),
    fs,
    keep: (name, value) => { window.localStorage.setItem(name, value) },
    forget: (name) => { window.localStorage.removeItem(name) },
    settings: settings.take,
    earlier: (offered) => settings.takeEarlier(offered) && openChoice.takeEarlier(offered),
    publishing: (text) => takeEarlierHolds(text, window.localStorage, (now) => { told.hold(now) }),
    keptNames: async (text) => await names.take(text),
    keyed: async (text) => await takeEndedIds(text, sites),
    sleep: async (ms) => await new Promise<void>((resolve) => { setTimeout(resolve, ms) }),
    condition: (id, words) => { host.condition(id, words) }
  }).then(async (end) => {
    if (!nodeMayStart(end)) return
    await lifecycle.hold()
    portTried()
    // A stand-in is reached through the browser's own redirect and not through the port, so it starts whether or not the port was taken.
    if (standIn) await lifecycle.start()
    // The settings an earlier version kept are in this page's storage now, so what it tells the browser's side is the person's. So is the earlier choice of opening a port, read now and not at the node's first start: a yes
    // asks the router for the port whether or not the node has been connected to yet.
    await openChoice.take()
    stopReporting = reporter.watch()
    stopReaching = reachWatch.watch()
  }).finally(() => { portTried() })
  window.addEventListener('pagehide', () => { stopWatching(); stopReporting(); stopReaching(); stopClock(); void publishing.stop(); void lifecycle.close() })

  // The reads and the keeps go to the node over the page's own `fetch`, which the browser holds to the declared loopback pattern; the node wakes at the first connection. They
  // go out only while the port is this page's (`node-port.ts`); a stand-in is reached through the browser's redirect, port or not.
  const toNode = heldPortFetch(async (url, init) => await fetch(url, init), { holds: () => standIn || lifecycle.holds(), tried })
  // The newest record seen of each IPNS name a page read is kept in the page's storage, so a record older than one seen is never taken after a restart.
  const sequences = storedSequences(window.localStorage)
  // The wait before the node is asked again for what it could not give does not wait out the node's own memory of a miss.
  const limits = test?.retryWaitMs === undefined ? undefined : { blockRetry: { ...LOCAL_NODE_BLOCK_RETRY, waitMs: test.retryWaitMs } }
  const reader = createNodeReader(toNode, NODE_ENDPOINT, limits, sequences, clock.now)
  // The lists of spaces are committed to the disk before the page answers for them (`durable-list.ts`), so a quit cannot lose one the browser or the node was told of.
  const kept = createKeptSpaces(lists(KEPT_SPACES))
  const send = async (url: string, init: RequestInit): Promise<Response> => await toNode(url, init)
  const keepDeps = { now: clock.now, endpoint: NODE_ENDPOINT, storeless: () => storeless, portTaken: () => !standIn && lifecycle.portTaken(), send, readBack: createReadBackReader(send), readied: () => { void forget.retry(); void sites.retry(); void copies.retry() }, kept: kept.note }
  const keeps = createKeeps(keepDeps)
  // One gate for the file reads by content id and by name, so a site's reads of both count against one figure.
  const mounts = new MountGate()
  const namedReads = createNamedReads({ node: keepDeps, reader, sequences, gate: mounts })
  // The copies of kept folders that sites open: their spaces are listed in the page's own durable storage, and what an earlier run listed is let go of once the page has taken in what an earlier node left.
  const copies = createKeptCopies({ keeps, named: namedReads, lines: createKeptSpaces(lists(KEPT_COPIES)), kept, after: held, note: (ending) => { notes.note('copies', ending) }, log: (line) => { console.log(line) } })
  // An import refused `unavailable` is refused at its start, before anything is held, so it ends `unsent`.
  const imports = new ImportBook({ log: (line) => { console.log(line) }, error: (code, reason) => code === 'invalid' ? host.refusal(reason) : code === 'limit' ? host.limit(reason) : host.unsent(reason) })
  // The publish and address groups: a folder the sites keep announced from this computer and the names they make. A site's names and keys are under its id, which a Clear of its data leaves; the book of the names kept put again is in the page's own durable storage.
  const names = createSiteNames({ now: clock.now, node: keepDeps, store: lists(KEPT_NAMES), on: () => settings.view().keepAnnounced, log: (line) => { console.log(line) } })
  const publishOps = createPublishOps(keepDeps)
  /** Whether the node holds something it announces or names, read from the node while it runs (a connection would start it), kept so that a launch that finds it held starts the node with its port. */
  const refreshHeld = async (wake = false): Promise<void> => {
    if (!wake && !lifecycle.running()) return
    const reply = await publishOps.run({ op: { op: 'publishing' }, deadlineMs: 10_000 }).catch(() => undefined)
    if (reply === undefined || !reply.ok || reply.published.op !== 'publishing') return
    notes.holding({ keys: reply.published.keys, roots: reply.published.roots, names: reply.published.names })
    const holds = reply.published.roots + reply.published.names > 0 || names.count() > 0
    keepHolds(window.localStorage, holds)
    if (told.hold(holds)) { publishing.changed(); lifecycle.rearm(); void reporter.tick(); void reachWatch.tick() }
  }
  /** A node that held something it announces or names is asked what it holds, which starts it: at a launch, and when the person switches announcing on again. With announcing off it starts nothing for them and asks the node nothing. */
  const wakeIfHeld = async (): Promise<void> => {
    if (settings.view().keepAnnounced && heldBefore(window.localStorage)) await refreshHeld(true)
  }
  const announced = createAnnounced({
    node: publishOps,
    names,
    keeps,
    notes,
    announcing: () => settings.view().keepAnnounced,
    relaySet: () => settings.view().publishRelay !== '',
    portOpens: () => host.router !== undefined && openChoice.on(),
    denied: publishing.denied,
    recheck: publishing.recheck,
    mapping: publishing.mapping,
    settled: publishing.settled,
    yes: publishing.yes,
    // The node answered the call that changed what it holds, so it is asked even while a start that opens its port is not over: nothing asks again after this, and a page that missed it would never say that visitors cannot open the site.
    changed: () => { void refreshHeld(true) },
    refusal: host.refusal,
    limit: host.limit,
    unavailable: host.unavailable,
    unsent: host.unsent
  })
  const provided = createProvided({ reads: createReads({ reader }, mounts), keeps, imports, named: namedReads, announced, copies, notes, refusal: host.refusal, limit: host.limit, unavailable: host.unavailable, unsent: host.unsent })
  host.provide('IPFS_0_1', provided.IPFS_0_1, { atOnce: CALLS_AT_ONCE })
  host.provide('IPFS_0_2', provided.IPFS_0_2, { atOnce: CALLS_AT_ONCE })
  host.provide('IPFS_0_3', provided.IPFS_0_3, { atOnce: CALLS_AT_ONCE })
  // The spaces the browser retired are written down in this page's own storage until the node has let go of what it held in them.
  // A clear retires every space, and what the node holds for any of them is in its store, listed or not: the store goes, and only then does the browser stop owing the clear. The start waits for an earlier node to be moved in first.
  const forget = createForget({ keeps, reader, kept, copies, sequences, pending: lists(PENDING_FORGETS), counted: (spaces) => { notes.owing({ spaces }) }, before: async (space) => await withdrawnUnder(publishOps, space), emptyStore: storeEmptiedAfter(held, async () => { await emptyStore({ lifecycle, fs }) }), log: (line) => { console.log(line) } })
  // The browser stops owing the spaces once they are committed, and keeps owing any the storage could not take; letting go of the pins is the retry's.
  // A Delete ends the ids of the sites it deletes: the names they kept put again and the keys the node made for them go with them, and the ids are written down until the node has let go of them.
  const sites = createSiteForget({ pending: lists(PENDING_SITES), counted: (sites) => { notes.owing({ sites }) }, letGo: async (id, space) => await siteLetGo({ publishOps, forgetNames: async (ended) => await names.forget(ended), changed: () => { void refreshHeld() } }, id, space), log: (line) => { console.log(line) } })
  host.onForget(siteForgetHandler(forget, sites))
  // What was retired while the node could not be asked is let go of once it is held, and again at each health check that passes.
  void held.then(async () => {
    await forget.retry()
    await sites.retry()
    // A launch that finds the node held starts it with its port: it announces what it held, and the names sites keep are put again. With Keep published sites announced off it starts nothing for them and asks the node nothing.
    await wakeIfHeld()
  })
}
