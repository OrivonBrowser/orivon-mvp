// The page of the fixture Swarm node the specs list in place of the package's node (`swarm-fixture.ts`): the package's own `get`, over the package's own verifying reader, with a node that is always ready, and the package's own publishing over the stand-in node a spec starts. It runs no
// Swarm node: the chunks come from the gateway fixture (`test/apps/swarm-gateway/`) listening at the port the package's declaration lists, which the reader reaches as it reaches a node. Bundled by the spec's support, never by the build.
import type { OrivonIntegrationHost } from '../../src/contracts/index.js'
import { SWARM_ENDPOINT } from '../../src/packages/swarm/integration/declaration.js'
import { createPin } from '../../src/packages/swarm/integration/pin.js'
import { createPublishing } from '../../src/packages/swarm/integration/publishing.js'
import { createFeedGet, createGet } from '../../src/packages/swarm/integration/read.js'
import { createTcpFetch } from '../../src/packages/swarm/integration/tcp-fetch.js'
import { keepReporting, sendUploadReport } from '../../src/packages/swarm/integration/upload-report.js'
import { checkStaged } from '../../src/packages/swarm/publisher/check-staged.js'
import { createNodeApi } from '../../src/packages/swarm/publisher/node-api.js'
import { Staging } from '../../src/packages/swarm/publisher/staged.js'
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
const reader = createReader({ fetch: nodeFetch, feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(window.localStorage) })
const get = createGet({ ensure: async () => {}, touch: () => {}, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_1', { get })
surface.provide('SWARM_0_2', { get })
const feedGet = createFeedGet({ ensure: async () => {}, touch: () => {}, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_3', { get, feedGet })
// The fourth code: the package's own publishing, over a node that is always ready and the stand-in node a spec starts at the port the package's declaration lists. A spec moves this page's clock on
// by setting `__orivonFixtureSkewMs` on it (`swarm-fixture.ts`), as an upload that stalls is a matter of minutes.
useErrorMakers({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words) })
const skewed = (): number => Date.now() + Number((window as unknown as { __orivonFixtureSkewMs?: number }).__orivonFixtureSkewMs ?? 0)
const staging = new Staging({ now: Date.now })
const node = createNodeApi({ endpoint: () => SWARM_ENDPOINT, fetch: nodeFetch })
const jobs = new UploadJobs({ now: skewed, changed: () => { void sendUploadReport(jobs.view()) } })
keepReporting(jobs)
const flow = createStagedUpload({ staging, node, nodeReady: async () => undefined, check: checkStaged, jobs, now: skewed })
const publishing = createPublishing({ staging, flow, node, ensure: async () => {}, touch: () => {}, now: skewed })
const pin = createPin({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words) })
surface.provide('SWARM_0_4', { get, feedGet, ...publishing, ...pin })
surface.onForget(async (partitions, cleared) => { staging.forget(cleared ? undefined : partitions); await reader.forget(partitions, cleared) })
