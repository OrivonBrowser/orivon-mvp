// The page of the fixture Swarm node the specs list in place of the package's node (`swarm-fixture.ts`): the package's own `get`, over the package's own verifying reader, with a node that is always ready. It runs no
// Swarm node: the chunks come from the gateway fixture (`test/apps/swarm-gateway/`) listening at the port the package's declaration lists, which the reader reaches as it reaches a node. Bundled by the spec's support, never by the build.
import type { OrivonIntegrationHost } from '../../src/contracts/index.js'
import { createFeedGet, createGet } from '../../src/packages/swarm/integration/read.js'
import { createTcpFetch } from '../../src/packages/swarm/integration/tcp-fetch.js'
import { memoryFeedIndexes, partitionedFeedIndexes } from '../../src/packages/swarm/reader/feed-indexes.js'
import { createReader } from '../../src/packages/swarm/reader/row.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

const net = surface.net
if (net === undefined) throw new Error('the fixture Swarm node needs the sockets its grants give it')
// The page reaches the node as the package's page does: over a connection `orivonIntegration.net` lends it.
// Held to six reads at once, as the package's pages are.
const reader = createReader({ fetch: createTcpFetch(async (options) => await net.connect(options)), feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(window.localStorage), limits: { perEndpointConcurrency: 6 } })
const get = createGet({ ensure: async () => {}, touch: () => {}, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_1', { get })
surface.provide('SWARM_0_2', { get })
const feedGet = createFeedGet({ ensure: async () => {}, touch: () => {}, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_3', { get, feedGet })
surface.onForget(reader.forget)
