// The page of the fixture Swarm node the specs list in place of the package's node (`swarm-fixture.ts`): the package's own `get`, over the package's own verifying reader, with a node that is always ready, the package's own publishing over the stand-in node a spec starts, and the package's own answers to its page. It runs no
// Swarm node: the chunks come from the gateway fixture (`test/apps/swarm-gateway/`) listening at the port the package's declaration lists, which the reader reaches as it reaches a node. Bundled by the spec's support, never by the build.
import type { OrivonIntegrationHost } from '../../src/contracts/index.js'
import { GUI_CHANNEL } from '../../src/packages/swarm/gui-channel.js'
import { SWARM_ENDPOINT } from '../../src/packages/swarm/integration/declaration.js'
import { answerGui, stampsOf } from '../../src/packages/swarm/integration/gui-answer.js'
import type { GuiAnswerer } from '../../src/packages/swarm/integration/gui-answer.js'
import { createOwnNodeKeeper } from '../../src/packages/swarm/integration/own-node.js'
import { createOwnNodeCounts } from '../../src/packages/swarm/integration/own-node-counts.js'
import { overDoors, startOwnNodeRelay } from '../../src/packages/swarm/integration/own-node-relay.js'
import { tellCounts } from '../../src/packages/swarm/integration/own-node-wire.js'
import { createIdbStore } from '../../src/packages/swarm/integration/page-store.js'
import { createPageVault } from '../../src/packages/swarm/publisher/page-vault.js'
import { createFeedCarry } from '../../src/packages/swarm/node/feed-carry.js'
import { WAITING_CONDITION, WAITING_CONDITION_WORDS, beforeNodeStarts, carryEarlierNode } from '../../src/packages/swarm/node/import-offered.js'
import { createPin } from '../../src/packages/swarm/integration/pin.js'
import { forgetFeeds } from '../../src/packages/swarm/integration/forget-feeds.js'
import { createOldCodes } from '../../src/packages/swarm/integration/old-codes.js'
import { createPublishing } from '../../src/packages/swarm/integration/publishing.js'
import { createFeedGet, createGet } from '../../src/packages/swarm/integration/read.js'
import { createTcpFetch } from '../../src/packages/swarm/integration/tcp-fetch.js'
import { keepReporting, sendUploadReport } from '../../src/packages/swarm/integration/upload-report.js'
import { checkStaged } from '../../src/packages/swarm/publisher/check-staged.js'
import { createFeedFlow } from '../../src/packages/swarm/publisher/feed-flow.js'
import { createFeedKeys } from '../../src/packages/swarm/publisher/feed-keys.js'
import { createNodeApi } from '../../src/packages/swarm/publisher/node-api.js'
import { Staging } from '../../src/packages/swarm/publisher/staged.js'
import { SwarmPublishStats } from '../../src/packages/swarm/publisher/stats.js'
import type { StagedUploadDeps } from '../../src/packages/swarm/publisher/staged-upload.js'
import { createStagedUpload } from '../../src/packages/swarm/publisher/staged-upload.js'
import { UploadJobs } from '../../src/packages/swarm/publisher/uploads.js'
import { useErrorMakers } from '../../src/packages/swarm/publisher/words.js'
import { memoryFeedIndexes, partitionedFeedIndexes } from '../../src/packages/swarm/reader/feed-indexes.js'
import { createReader } from '../../src/packages/swarm/reader/row.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

const net = surface.net
if (net === undefined) throw new Error('the fixture Swarm node needs the sockets its grants give it')
// The page reaches the node as the package's page does: over a connection `orivonIntegration.net` lends it, for a read and for a publish alike.
const nodeFetch = createTcpFetch(async (options) => await net.connect(options))
// Held to six reads at once, as the package's pages are.
const reader = createReader({ fetch: nodeFetch, feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(window.localStorage), limits: { perEndpointConcurrency: 6 } })
const get = createGet({ ensure: async () => {}, touch: () => {}, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_1', { get })
const feedGet = createFeedGet({ ensure: async () => {}, touch: () => {}, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
// The fourth code: the package's own publishing, over a node that is always ready and the stand-in node a spec starts at the port the package's declaration lists. A spec moves this page's clock on
// by setting `__orivonFixtureSkewMs` on it (`swarm-fixture.ts`), as an upload that stalls is a matter of minutes.
useErrorMakers({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words), limit: (words) => surface.limit(words, words), unsent: (words) => surface.unsent(words) })
const skewed = (): number => Date.now() + Number((window as unknown as { __orivonFixtureSkewMs?: number }).__orivonFixtureSkewMs ?? 0)
const staging = new Staging({ now: Date.now })
const node = createNodeApi({ endpoint: () => SWARM_ENDPOINT, fetch: nodeFetch })
let gui: GuiAnswerer | undefined
const jobs = new UploadJobs({ now: skewed, changed: () => { void sendUploadReport(jobs.view()); gui?.changed() } })
keepReporting(jobs)
// The node the person named, kept as the package's page keeps it (`src/packages/swarm/integration/host.ts`): its address and choice in this page's storage, its token sealed by `secrets` in the page's store, its
// requests over the connection the page is lent, and the package page's requests relayed through the browser. The counts it tells the browser's side are the report's.
const vault = createPageVault({ store: createIdbStore('swarm-node'), secrets: surface.secrets })
void vault.ready().catch(() => {})
const counts = createOwnNodeCounts(() => { tellCounts(counts.reading()) })
const keeper = createOwnNodeKeeper({
  storage: { get: () => window.localStorage.getItem('own-node'), set: (text) => { window.localStorage.setItem('own-node', text) }, remove: () => { window.localStorage.removeItem('own-node') } },
  vault,
  send: nodeFetch,
  readBack: counts.readBack,
  checked: counts.checked
})
const relay = startOwnNodeRelay({ keeper, ...overDoors() })
// What the page holds is told again once its vault has loaded: the first word, made before it did, would say that no token is kept.
void vault.ready().then(async () => { await relay.tell() }, () => {})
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
  nodeReady: async () => undefined,
  check: checkStaged,
  jobs,
  now: skewed,
  counted: counts.uploaded,
  verdicted: counts.verdicted
})
// The feeds an earlier version made are carried in as the package's page carries them, when the browser offers them: a feed call waits for that to be over, as the package's page makes it wait.
const earlier = carryEarlierNode({
  feeds: createFeedCarry({ vault, secrets: surface.secrets }),
  fetch: async (input, init) => await fetch(input, init),
  store: createIdbStore('swarm-node'),
  secrets: surface.secrets,
  own: { keep: async (setting, token) => { const kept = await keeper.carry(setting, token); void relay.tell(); return kept }, undo: async () => { await keeper.uncarry(); void relay.tell() } },
  keep: (name, value) => { window.localStorage.setItem(name, value) },
  forget: (name) => { window.localStorage.removeItem(name) },
  sleep: async (ms) => { await new Promise((resolve) => { setTimeout(resolve, ms) }) },
  waiting: (on) => { if (on) surface.condition(WAITING_CONDITION, WAITING_CONDITION_WORDS); else surface.condition(WAITING_CONDITION) },
  failed: (words) => { surface.condition(WAITING_CONDITION, words) }
})
// The feeds, kept as the package's page keeps them: in the page's vault under the id of the site each call serves.
const feeds = createFeedKeys(vault)
const feedFlow = createFeedFlow({ node, nodeReady: async () => undefined, chosen: () => keeper.chosen(), own: () => keeper.handle(), feeds, stats: new SwarmPublishStats(() => {}, () => keeper.chosen(), () => counts.reading()), now: skewed }, () => {})
const publishing = createPublishing({ staging, flow, node, chosen, ensure: async () => {}, touch: () => {}, now: skewed, feeds: feedFlow, settled: async () => { await vault.ready(); await beforeNodeStarts(earlier, (words) => surface.unsent(words)) } })
const pin = createPin({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words), unsent: (words) => surface.unsent(words) })
surface.provide('SWARM_0_4', { get, feedGet, ...publishing, ...pin })
const publishOld = createOldCodes(publishing)
surface.provide('SWARM_0_2', { get, ...publishOld })
surface.provide('SWARM_0_3', { get, feedGet, ...publishOld })
surface.onForget(async (partitions, cleared, siteIds) => { staging.forget(cleared ? undefined : partitions); await reader.forget(partitions, cleared); await vault.ready(); await forgetFeeds(feeds, siteIds) })
// The package's own page asks this page over the channel of the origin, and is answered by the package's own answerer: the node is always ready, and the batches listed are those of the node the person chose.
gui = answerGui({
  channel: new BroadcastChannel(GUI_CHANNEL),
  keeper,
  node: () => ({ state: 'ready' }),
  uploads: () => jobs.view(),
  list: stampsOf({ keeper, node, lifecycle: { running: () => true, touch: () => {} } }),
  told: async () => { await relay.tell() }
})
