// The Swarm reader's hidden page, as the browser serves it from the files it ships: it answers `PROTOCOL_0_1` for the scheme `bzz`, reads the node on this computer over a connection `orivonIntegration.net` lends the page
// (the browser keeps every page's `fetch` away from the node's port, and the connection is held to the loopback pattern the declaration lists), wakes the node with one call of its code, keeps the newest index it saw of each feed, and the chunks and feed updates it verified for each space, in the page's own storage.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { SWARM_NODE_CODE, SWARM_WAKE_REFERENCE } from '../integration/declaration.js'
import { createTcpFetch } from '../integration/tcp-fetch.js'
import type { Connect } from '../integration/tcp-fetch.js'
import { memoryFeedIndexes, partitionedFeedIndexes } from './feed-indexes.js'
import { createKeptStore } from './kept-chunks.js'
import { createSwarmRow } from './row.js'

const PROTOCOL_CODE = 'PROTOCOL_0_1'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
/** The connection the browser lends this page, asked for when a read needs it. The page an install is testing is given a `net` that refuses every socket, so a read made there ends `unavailable`, and the install check proves what the page provides, never a read. */
const connect: Connect = async (options) => {
  const net = surface.net
  if (net === undefined) throw new Error('the Swarm reader needs the connection its grant gives it')
  return await net.connect(options)
}

/** Asks the node page for its start: the call answers once the node can be read from, and a node that cannot start answers `unavailable` with its reason. */
const wake = async (): Promise<void> => {
  try {
    const handle = await surface.use(SWARM_NODE_CODE)
    if (handle === null) throw new Error('the Swarm node is not installed')
    const get = handle.get
    if (get === undefined) throw new Error('the Swarm node cannot read now')
    await get(SWARM_WAKE_REFERENCE)
  } catch (error) {
    throw new ResolutionError('unavailable', error instanceof Error && error.message !== '' ? error.message : 'the Swarm node could not be started')
  }
}

// A warning of the page is what the browser writes to the log a bug report carries, tagged with this host, so what a mount and a large file read came to is in a report.
const log = (line: string): void => { console.warn(line) }
// No more than six reads are open to the node at once, as the page's own `fetch` was held to: each is a connection of this page and an accepted one of the node page's listener, and both count against the sockets the declaration grants.
const row = createSwarmRow({ fetch: createTcpFetch(connect), feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(window.localStorage, { log }), wake, kept: createKeptStore('swarm-kept'), log, limits: { perEndpointConcurrency: 6 } })
surface.provide(PROTOCOL_CODE, { canonical: row.canonical, mount: row.mount, read: row.read })
surface.onForget(row.forget)
