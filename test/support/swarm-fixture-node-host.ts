// The page of the fixture Swarm node the specs list in place of the package's node (`swarm-fixture.ts`): the package's own `get`, over the package's own verifying reader, with a node that is always ready. It runs no
// Swarm node: the chunks come from the gateway fixture (`test/apps/swarm-gateway/`) listening at the port the package's declaration lists, which the reader reaches as it reaches a node. Bundled by the spec's support, never by the build.
import type { OrivonIntegrationHost } from '../../src/contracts/index.js'
import { createFeedGet, createGet } from '../../src/packages/swarm/integration/read.js'
import { memoryFeedIndexes, partitionedFeedIndexes } from '../../src/packages/swarm/reader/feed-indexes.js'
import { createReader } from '../../src/packages/swarm/reader/row.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

const reader = createReader({ feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(window.localStorage) })
const get = createGet({ ensure: async () => {}, touch: () => {}, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_1', { get })
surface.provide('SWARM_0_2', { get })
const feedGet = createFeedGet({ ensure: async () => {}, touch: () => {}, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_3', { get, feedGet })
// The fourth code lists every function of its publish and keep groups: this node publishes nothing and keeps nothing, so each says so.
const none = async (): Promise<never> => { throw surface.unavailable('this fixture node publishes and keeps nothing') }
surface.provide('SWARM_0_4', { get, feedGet, uploadBegin: none, uploadChunk: none, upload: none, uploadStatus: none, feedCreate: none, feedUpdate: none, batches: none, pin: none, unpin: none, pins: none })
surface.onForget(reader.forget)
