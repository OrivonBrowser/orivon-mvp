// The Swarm node's hidden page, as the browser serves it from the files it ships: the node runs in this page, started by the first call that needs it and stopped after ten minutes with
// none. Its sockets are `orivonIntegration.net`, its files this page's own storage, its chain the package's own call of `GNOSIS_NET_0_1`.
import type { CodeHandle, OrivonIntegrationHost } from '../../../contracts/index.js'
import manifest from '../../../../resources/swarm-node/swarm-node.json'
import { SWARM_API_PORT, SWARM_CHAIN_CODE } from './declaration.js'
import { KEY_SECRET_NAME, WAITING_CONDITION, WAITING_CONDITION_WORDS, beforeNodeStarts, carryEarlierNode } from '../node/import-offered.js'
import { keptKeyFor } from '../node/keystore.js'
import { keySecretOf } from '../node/secret.js'
import { createApiPort } from './api-port.js'
import { createCheckedReader } from './checked-bytes.js'
import { createNodeLifecycle } from './lifecycle.js'
import { instantiateFromOrigin } from '../../../protocols/local-node/component-source.js'
import { keptInStorage, startSwarmNode } from './node-page.js'
import { createPageFiles } from './page-fs.js'
import { createTcpFetch } from './tcp-fetch.js'
import { createReader } from '../reader/row.js'
import { memoryFeedIndexes, partitionedFeedIndexes } from '../reader/feed-indexes.js'
import { createKeptStore } from '../reader/kept-chunks.js'
import { createFeedGet, createGet } from './read.js'
import type { PageNet } from './page-net.js'
import { createIdbStore } from './page-store.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
const net = surface.net as PageNet | undefined
if (net === undefined) throw new Error('the Swarm node needs the sockets its grants give it')

const read = createCheckedReader(manifest.files, async (file) => new Uint8Array(await (await fetch(new URL(`/${file}`, location.href))).arrayBuffer()))

/** Where the sealed password is kept between starts. */
const cipher = { get: () => window.localStorage.getItem(KEY_SECRET_NAME), set: (value: string) => { window.localStorage.setItem(KEY_SECRET_NAME, value) } }

const store = createIdbStore('swarm-node')

/**
 * An earlier version's wallet and storage, when the browser lends them, are copied into the store before the node ever runs on it. While the browser cannot offer them yet the node
 * is not started (it would make a wallet of its own, and the earlier one could not be moved in after), and the page's condition, and so the report, say it waits. A carry that failed
 * leaves the node down for the same reason, and the condition says why; the next start asks again.
 */
const earlier = carryEarlierNode({
  fetch: async (input, init) => await fetch(input, init),
  store,
  secrets: surface.secrets,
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

const lifecycle = createNodeLifecycle({
  start: async () => {
    await beforeNodeStarts(earlier, (words) => surface.unavailable(words))
    const { secret, address } = await keptKeyFor(store, await keySecretOf(surface.secrets, cipher))
    const node = await startSwarmNode({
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
        if (state.state === 'failed') surface.condition('node', state.reason.slice(0, 80))
        else surface.condition('node')
      }
    })
    void node.finished.then(api.release, api.release)
    return { ...node, stop: async () => { await node.stop(); api.release() } }
  }
})

// The node's API is the page's own listener, which the browser keeps every page's `fetch` away from: the page asks its node over a connection `orivonIntegration.net` gives it.
const nodeFetch = createTcpFetch(async (options) => await net.connect(options))

/**
 * Reads files of Swarm content through the verifying reader over the node's own API, in the space of the site each call serves. `get` starts the node first, so the first read of a sleeping node waits
 * for it; the reader's page asks for the reference that names no content to wake the node before a page load.
 */
// A warning of the page is what the browser writes to the log a bug report carries, tagged with this host: a slow or partial read leaves its counts there, never an address or a site.
const log = (line: string): void => { console.warn(line) }
// No more than six reads are open to the node at once, as the page's own `fetch` was held to: each is a connection of the page and an accepted one of the node's listener, and both count against the sockets the declaration grants.
const reader = createReader({ fetch: nodeFetch, feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(window.localStorage, { log }), kept: createKeptStore('swarm-kept'), log, limits: { perEndpointConcurrency: 6 } })
const get = createGet({ ensure: lifecycle.ensure, touch: lifecycle.touch, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_1', { get })
// The read group of the second code is the same function: its publish group is the browser's.
surface.provide('SWARM_0_2', { get })
// The third code adds the newest update of a feed, read through the node for each call.
const feedGet = createFeedGet({ ensure: lifecycle.ensure, touch: lifecycle.touch, reader, refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable })
surface.provide('SWARM_0_3', { get, feedGet })
surface.onForget(reader.forget)
void api.hold()
