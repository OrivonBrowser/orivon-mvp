// The Swarm node's hidden page, as the browser serves it from the files it ships: the node runs in this page, started by the first call that needs it and stopped after ten minutes with
// none. Its sockets are `orivonIntegration.net`, its files this page's own storage, its chain the package's own call of `GNOSIS_NET_0_1`.
import type { CodeHandle, OrivonIntegrationHost } from '../../../contracts/index.js'
import manifest from '../../../../resources/swarm-node/swarm-node.json'
import { SWARM_API_PORT, SWARM_CHAIN_CODE, SWARM_ENDPOINT } from './declaration.js'
import { KEY_SECRET_NAME, WAITING_CONDITION, WAITING_CONDITION_WORDS, beforeNodeStarts, carryEarlierNode } from '../node/import-offered.js'
import { keptKeyFor } from '../node/keystore.js'
import { keySecretOf } from '../node/secret.js'
import { createApiPort } from './api-port.js'
import { createChainReporter } from './chain-report.js'
import { createCheckedReader } from './checked-bytes.js'
import { createNodeLifecycle } from './lifecycle.js'
import { createOwnNodeKeeper } from './own-node.js'
import { createOwnNodeCounts } from './own-node-counts.js'
import { overDoors, startOwnNodeRelay } from './own-node-relay.js'
import { tellCounts } from './own-node-wire.js'
import { tellFeedCounts } from './feed-report.js'
import { instantiateFromOrigin } from '../../../protocols/local-node/component-source.js'
import { keptInStorage, startSwarmNode } from './node-page.js'
import { createPageClock } from '../../../protocols/local-node/clock-lead.js'
import { createPageFiles } from './page-fs.js'
import { createReader } from '../reader/row.js'
import { memoryFeedIndexes, partitionedFeedIndexes } from '../reader/feed-indexes.js'
import { createKeptStore } from '../reader/kept-chunks.js'
import { createFeedGet, createGet } from './read.js'
import type { PageNet } from './page-net.js'
import { createIdbStore } from './page-store.js'
import { createPin } from './pin.js'
import { createFeedCarry } from '../node/feed-carry.js'
import { createPageVault } from '../publisher/page-vault.js'
import { createFeedKeys } from '../publisher/feed-keys.js'
import { createFeedFlow } from '../publisher/feed-flow.js'
import { SwarmPublishStats } from '../publisher/stats.js'
import { createOldCodes } from './old-codes.js'
import { createPublishing } from './publishing.js'
import { forgetFeeds } from './forget-feeds.js'
import { createTcpFetch } from './tcp-fetch.js'
import { keepReporting, sendUploadReport } from './upload-report.js'
import { GUI_CHANNEL } from '../gui-channel.js'
import { answerGui, createNodeFacts, sendLeadReport, stampsOf, tracked } from './gui-answer.js'
import type { GuiAnswerer } from './gui-answer.js'
import { checkStaged } from '../publisher/check-staged.js'
import { createNodeApi } from '../publisher/node-api.js'
import { NODE_DOWN } from '../publisher/page-words.js'
import { Staging } from '../publisher/staged.js'
import type { StagedUploadDeps } from '../publisher/staged-upload.js'
import { createStagedUpload } from '../publisher/staged-upload.js'
import { UploadJobs } from '../publisher/uploads.js'
import { useErrorMakers } from '../publisher/words.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
const net = surface.net as PageNet | undefined
if (net === undefined) throw new Error('the Swarm node needs the sockets its grants give it')

const read = createCheckedReader(manifest.files, async (file) => new Uint8Array(await (await fetch(new URL(`/${file}`, location.href))).arrayBuffer()))

/** Where the sealed password is kept between starts. */
const cipher = { get: () => window.localStorage.getItem(KEY_SECRET_NAME), set: (value: string) => { window.localStorage.setItem(KEY_SECRET_NAME, value) } }

const store = createIdbStore('swarm-node')

// The node's API is the page's own listener, which the browser keeps every page's `fetch` away from: the page asks its node, for a read and for a publish alike, over a connection `orivonIntegration.net` gives it.
const nodeFetch = createTcpFetch(async (options) => await net.connect(options))

// The node the person named, kept here: its address and choice in this page's storage, its token sealed by this page's `secrets`, its requests sent over the connection the page is lent. The package's page
// asks about it through the browser (`./own-node-relay.ts`); an upload goes to it only while the person chose it, and never to the browser's own node instead. What the page counts of it (checks, uploads,
// read-backs by how each ended) is told to the browser's side for the report (`./own-node-counts.ts`).
const ownVault = createPageVault({ store, secrets: surface.secrets })
void ownVault.ready().catch(() => {})
const OWN_NODE_KEY = 'own-node'
const counts = createOwnNodeCounts(() => { tellCounts(counts.reading()) })
const keeper = createOwnNodeKeeper({
  storage: { get: () => window.localStorage.getItem(OWN_NODE_KEY), set: (text) => { window.localStorage.setItem(OWN_NODE_KEY, text) }, remove: () => { window.localStorage.removeItem(OWN_NODE_KEY) } },
  vault: ownVault,
  send: nodeFetch,
  readBack: counts.readBack,
  checked: counts.checked
})
const relay = startOwnNodeRelay({ keeper, ...overDoors() })
// What the page holds is told again once its vault has loaded: the first word, made before it did, would say that no token is kept.
void ownVault.ready().then(async () => { await relay.tell() }, () => {})

/**
 * An earlier version's wallet and storage, when the browser lends them, are copied into the store before the node ever runs on it. While the browser cannot offer them yet the node
 * is not started (it would make a wallet of its own, and the earlier one could not be moved in after), and the page's condition, and so the report, say it waits. A carry that failed
 * leaves the node down for the same reason, and the condition says why; the next start asks again.
 */
const earlier = carryEarlierNode({
  // A feed the page already holds under the id and label of one the browser offers is the page's own: the browser keeps its record, and the page counts it as a key left there (the count, never the feed).
  feeds: createFeedCarry({ vault: ownVault, secrets: surface.secrets, left: (count) => { for (let each = 0; each < count; each += 1) stats.keyStood('left') } }),
  fetch: async (input, init) => await fetch(input, init),
  store,
  secrets: surface.secrets,
  // The node the person named, which an earlier version kept in the profile, is kept by this page now: carried once beside the earlier node, and shown to the package's page as soon as it is held.
  own: { keep: async (setting, token) => { const kept = await keeper.carry(setting, token); void relay.tell(); return kept }, undo: async () => { await keeper.uncarry(); void relay.tell() } },
  // The node the person named could not be kept: the earlier node is carried all the same, and the browser offers the person's node again at the next start. A line of the page's log says so, never an address or a token.
  onOwnHeld: () => { console.warn('[orivon][swarm-node] the node the person named was not carried in; the browser keeps it and offers it again at the next start') },
  keep: (name, value) => { window.localStorage.setItem(name, value) },
  forget: (name) => { window.localStorage.removeItem(name) },
  sleep: async (ms) => { await new Promise((resolve) => { setTimeout(resolve, ms) }) },
  waiting: (on) => { if (on) surface.condition(WAITING_CONDITION, WAITING_CONDITION_WORDS); else surface.condition(WAITING_CONDITION) },
  failed: (words) => { surface.condition(WAITING_CONDITION, words) }
})

/** The node's API port is the page's from its start, and a connection to it starts the node, which then listens on it through this listener. */
const api = createApiPort({ listen: async (options) => await net.listen(options), port: SWARM_API_PORT, wake: async () => await lifecycle.ensure(), condition: surface.condition })
const nodeNet: PageNet = {
  connect: async (options) => await net.connect(options),
  listen: async (options) => options.port === SWARM_API_PORT ? api.listener() : await net.listen(options),
  udpBind: async (options) => await net.udpBind(options),
  lookup: async (options) => await net.lookup(options)
}

// What the package's own page shows of how the node stands: the page records each start, failure and stop, and the answerer below tells the page when one happens.
let gui: GuiAnswerer | undefined
const facts = createNodeFacts(() => { gui?.changed() })

// What the node's chain counted (how each call ended, how each transaction was decided) and where its key stands are told to the browser's side for the report, with the counts of the runs before this one (`./chain-report.ts`).
const chainReporter = createChainReporter()

// How far this computer's clock is off, as the browser's side lends it: the node's wall clock carries the part enough servers agree on.
const clock = createPageClock(async (path) => await fetch(path))
clock.watch()

/** What keeps the node that runs from serving, as it last said. */
let standstill: string | undefined

const lifecycle = createNodeLifecycle({
  busy: () => jobs.sendingThroughBuiltIn(),
  start: tracked(facts, async () => {
    // A port another program held when the page loaded may be free now: the node takes it, or fails saying which port is not its own.
    await api.ensure()
    await beforeNodeStarts(earlier, (words) => surface.unsent(words))
    const { secret, address, setAside } = await keptKeyFor(store, await keySecretOf(surface.secrets, cipher))
    if (setAside === true) console.warn('[orivon][swarm-node] the key the node kept could not be opened; it is kept beside the new one the node made')
    // The key the node starts with: a kept password whose keystore could not be made ready starts it for this run only.
    chainReporter.keyed(secret.kept)
    await clock.refresh()
    const node = await startSwarmNode({
      clockLead: clock.nodeLead,
      net: nodeNet,
      files: await createPageFiles(store, { keep: keptInStorage }),
      secret,
      wallet: () => address,
      // No `fetcher`: a poll of the port is a connection the page's own listener takes for a call for the node, which would keep it from ever idling out, and nothing the page reports reads the peers.
      read,
      loader: { instantiate: instantiateFromOrigin },
      call: async (code, fn, args) => {
        const handle: CodeHandle | null = await surface.use(code as typeof SWARM_CHAIN_CODE)
        const member = handle?.[fn]
        if (member === undefined) throw surface.unavailable('the chain is not available')
        return await member(...args)
      },
      onState: (state) => {
        if (state.state === 'failed') { surface.condition('node', state.reason.slice(0, 80)); facts.failed(state.reason) }
        else surface.condition('node')
        // The node goes on trying, so this is no failure of it: its card's page says it, a read that got no answer says it, and so does the log a report carries.
        standstill = state.state === 'starting' ? state.reason : undefined
        if (standstill !== undefined) console.warn(`[orivon][swarm-node] ${standstill}`)
        if (state.state === 'starting' && lifecycle.running()) facts.running(standstill)
        if (state.state === 'off') facts.stopped()
      }
    })
    chainReporter.began(node.chain, node.finished)
    void node.finished.then(api.release, api.release)
    return { ...node, stop: async () => { await node.stop(); chainReporter.ended(node.chain); api.release() } }
  })
})

/**
 * Reads files of Swarm content through the verifying reader over the node's own API, in the space of the site each call serves. `get` starts the node first, so the first read of a sleeping node waits
 * for it; the reader's page asks for the reference that names no content to wake the node before a page load.
 */
// A warning of the page is what the browser writes to the log a bug report carries, tagged with this host: a slow or partial read leaves its counts there, never an address or a site.
const log = (line: string): void => { console.warn(line) }
// No more than six reads are open to the node at once, as the page's own `fetch` was held to: each is a connection of the page and an accepted one of the node's listener, and both count against the sockets the declaration grants.
const reader = createReader({ fetch: nodeFetch, feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(window.localStorage, { log }), kept: createKeptStore('swarm-kept'), log, limits: { perEndpointConcurrency: 6 } })
const get = createGet({ ensure: lifecycle.ensure, touch: lifecycle.touch, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable, standstill: () => standstill })
surface.provide('SWARM_0_1', { get })
// The third code adds the newest update of a feed, read through the node for each call.
const feedGet = createFeedGet({ ensure: lifecycle.ensure, touch: lifecycle.touch, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable, standstill: () => standstill })

// The fourth code: reads as the third, and the publish and keep groups. A folder is staged in this page's memory for the space of the site that sends it and never written to disk.
useErrorMakers({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words), limit: (words) => surface.limit(words, words), unsent: (words) => surface.unsent(words) })
const staging = new Staging({ now: Date.now })
const node = createNodeApi({ endpoint: () => SWARM_ENDPOINT, fetch: nodeFetch })
const jobs = new UploadJobs({ now: Date.now, changed: () => { void sendUploadReport(jobs.view()); gui?.changed() } })
keepReporting(jobs)
// The node the person chose, read when an upload begins and when the batches are listed: both follow the same choice.
const chosen: NonNullable<StagedUploadDeps['chosen']> = () => {
  const kind = keeper.chosen()
  const handle = kind === 'own' ? keeper.handle() : undefined
  return { kind, handle: handle === undefined ? undefined : { kind: 'own', node: handle.node, ready: handle.ready } }
}
const flow = createStagedUpload({
  staging,
  node,
  chosen,
  nodeReady: async () => await lifecycle.ensure().then(() => undefined, () => NODE_DOWN),
  check: checkStaged,
  jobs,
  now: Date.now,
  counted: counts.uploaded,
  verdicted: counts.verdicted
})
// The feeds of the sites this page serves: each is kept in the page's secrets under the id of the site the call carries, which survives a Clear of the site's data and ends with a Delete of it. The person's yes to
// a feed's update is the browser's gate, asked before the call arrives, so the page asks nothing of its own.
const feeds = createFeedKeys(ownVault)
const stats = new SwarmPublishStats(log, () => keeper.chosen(), () => counts.reading(), () => { const { feedCreates, feedUpdates } = stats.reading(); tellFeedCounts(feedCreates, feedUpdates) })
const feedFlow = createFeedFlow({ node, nodeReady: async () => await lifecycle.ensure().then(() => undefined, () => NODE_DOWN), chosen: () => keeper.chosen(), own: () => keeper.handle(), feeds, stats, now: Date.now }, () => {})
// A feed is read only once the vault has loaded and the feeds an earlier version kept have been carried in: before that a feed of a site would look like none, and a new one would be made over it.
const feedsSettled = async (): Promise<void> => {
  await ownVault.ready()
  await beforeNodeStarts(earlier, (words) => surface.unsent(words))
}
const publishing = createPublishing({ staging, flow, node, chosen, ensure: lifecycle.ensure, touch: lifecycle.touch, now: Date.now, feeds: feedFlow, settled: feedsSettled })
const pin = createPin({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words), unsent: (words) => surface.unsent(words) })
surface.provide('SWARM_0_4', { get, feedGet, ...publishing, ...pin })
// The two codes before it keep their feeds and batches, answered by the same functions; their `upload` takes no content id, so it says where the files go.
const publishOld = createOldCodes(publishing)
surface.provide('SWARM_0_2', { get, ...publishOld })
surface.provide('SWARM_0_3', { get, feedGet, ...publishOld })
setInterval(() => { staging.sweep() }, 30_000)
// A Delete of a site ends the id it was handed, and with it what is kept under it: the feeds. A Clear tells no id, so the feeds stay.
surface.onForget(async (partitions, cleared, siteIds) => {
  staging.forget(cleared ? undefined : partitions)
  await reader.forget(partitions, cleared)
  await ownVault.ready()
  await forgetFeeds(feeds, siteIds)
})

// The package's own page asks this page over the channel of the origin: what the node's state is, which batches the node that publishes lists, which uploads are under way and the node the person named, and the
// person's requests about that node, which this page's keeper answers. A read lists the batches of the node the person chose and starts nothing: the browser's own node is asked only while it runs.
gui = answerGui({
  channel: new BroadcastChannel(GUI_CHANNEL),
  keeper,
  node: facts.now,
  uploads: () => jobs.view(),
  list: stampsOf({ keeper, node, lifecycle }),
  told: async () => { await relay.tell() },
  lead: (state) => { void sendLeadReport(state) }
})
void api.hold()
