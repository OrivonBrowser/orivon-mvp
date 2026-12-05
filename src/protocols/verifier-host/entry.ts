// The verifier host's utility-process entry: every untrusted parser (UnixFS,
// dag-pb, IPNS protobuf, the light client's WASM, CCIP answers) runs here,
// never in the main process. It reaches the network through Electron's
// net, so a configured proxy applies -- with one deliberate exception,
// dns-fallback.ts's direct connection to a gateway `config.unproxiedGateways`
// already found to have no proxy in front of it, taken only once `net`
// itself has failed that gateway and a DNS-over-HTTPS answer disagreed with
// the system resolver's (A251, docs/open-questions.md), and the pinned dials of CCIP-Read and
// of a record's web server while no proxy applies. A tunnel-profile
// website's fetches leave through routed-fetch.ts instead, never through net.
// It is started and restarted by src/main/verifier/.

import { net } from 'electron'
import { createDirectFetch } from './direct-fetch.js'
import { guardHostFetch, guardHostResolvers } from './integration-guard.js'
import { createLiveNamePaths } from './live-name-paths.js'
import type { LiveNamePaths } from './live-name-paths.js'
import { RECORD_FETCH_OPTIONS } from './record-fetch-options.js'
import { createRequestsRoad } from './requests-road.js'
import type { RequestsRoad } from './requests-road.js'
import { lookup } from 'node:dns/promises'
import { Worker } from 'node:worker_threads'
import { ChunkCheckPool } from './chunk-check-pool.js'
import { createOutsideFetch } from './outside-fetch.js'
import { createLocalRpcFetch } from './local-rpc-fetch.js'
import { createRoutedFetch } from './routed-fetch.js'
import { startHeliosLightClient } from './light-client/light-client.js'
import type { FromHost, ToHost } from './protocol.js'
import { RequestsInFlight, errorText } from './requests-in-flight.js'
import { createRelayedAddresses } from './relayed-addresses.js'
import type { RelayedAddresses } from './relayed-addresses.js'
import { createReaderWordAsker } from './reader-word-asker.js'
import type { ReaderWordAsker } from './reader-word-asker.js'
import { startHost } from './service.js'
import type { RunningHost } from './service.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
/** The code of the chunk check thread as a string; the main build replaces this name with it, and fails if it cannot. */
declare const __ORIVON_CHUNK_CHECK_WORKER__: string
const FIXTURES_ALLOWED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

function post (message: FromHost): void {
  process.parentPort.postMessage(message)
}

/** The names the person asked to resolve outside the tunnel: the system's own resolver, which neither the front nor the proxy setting of this process reaches. */
const resolveOutsideTunnel = async (name: string): Promise<readonly string[]> => (await lookup(name, { all: true })).map((entry) => entry.address)

function main (): void {
  // A rejection nothing observed would end this process, and every `.eth` page with it; each request's own handler catches what it expects.
  process.on('unhandledRejection', (reason) => { console.error('[verifier] unhandled rejection:', reason) })
  let host: Promise<RunningHost> | undefined
  const requests = new RequestsInFlight()
  let relayed: RelayedAddresses | undefined
  let readers: ReaderWordAsker | undefined
  // The paths main sent, read by the host's own lookups, which never take a name on the integration path.
  let paths: LiveNamePaths | undefined
  // Whether main points this process's requests at a front that decides a name on the integration path, which the host's fetch reads before it sends one.
  let road: RequestsRoad | undefined
  process.parentPort.on('message', (event) => {
    const message = event.data as ToHost
    if (message.type === 'start') {
      if (host !== undefined) return
      const { front } = message.config
      paths = createLiveNamePaths(message.config.namePaths, (line) => { console.warn(line) })
      road = createRequestsRoad(message.config.requestsCarried, (line) => { console.warn(line) })
      // A name is never resolved on this computer while the tunnel carries the host's requests: the far end resolves it.
      const own = front === undefined
        ? async (name: string): Promise<readonly string[]> => (await net.resolveHost(name)).endpoints.map((endpoint) => endpoint.address)
        : async (): Promise<readonly string[]> => { throw new Error('a name is resolved at the far end of the tunnel, not on this computer') }
      const { resolveHost, resolveOutside } = guardHostResolvers(paths, { own, outside: resolveOutsideTunnel })
      relayed = createRelayedAddresses({ post, own: resolveHost })
      readers = createReaderWordAsker({ post })
      host = startHost(message.config, {
        // No HTTP cache: one would answer a block another site's pages fetched faster, and so tell a page where the person has been (A256).
        // No credentials: this process's fetches are gateways, RPCs and DNS-over-HTTPS endpoints, never a page's own request, so nothing here should carry a cookie or a client certificate a session might hold.
        // The sign-in of the front these requests are pointed at is answered in main for this process alone (`../../main/verifier/host-login.ts`), so `net.fetch` carries it whichever front that is, and this process holds no front's secret.
        // A name on the integration path leaves only while main says a front decides it: `net` has no session, so nothing in main sees the request, and the setting that carries it decides the name.
        fetch: guardHostFetch(paths, road, async (url, init) => await net.fetch(url, { ...init, cache: 'no-store', credentials: 'omit' })),
        resolveHost,
        // The check of a CCIP-Read gateway judges a name by the name relay's lookup while the relay runs, main's to give.
        resolveForCheck: relayed.resolve,
        // Whether the word of the reader behind a row counts as the check of what it serves is main's to say: ratings live there.
        readerCounts: readers.counts,
        readerCountsNow: readers.countsNow,
        post,
        startLightClient: startHeliosLightClient,
        fixturesAllowed: FIXTURES_ALLOWED,
        directFetch: createDirectFetch(),
        ccipFetch: createDirectFetch({ allowPost: true, allowRedirect: true }),
        recordFetch: createDirectFetch(RECORD_FETCH_OPTIONS),
        // A tunnel profile's website's only way to the network: Node sockets to that profile's front, never `net`. A test build's fixture gateways are plain HTTP.
        routedFetch: (tunnel) => createRoutedFetch({ front: () => message.config.profileFronts?.[tunnel], allowHttp: FIXTURES_ALLOWED }),
        // What the person asked to run outside the tunnel leaves on Node's own sockets, to addresses this process resolves and checks.
        outside: { send: createOutsideFetch(createDirectFetch({ allowPost: true }), resolveOutside), resolveHost: resolveOutside },
        // A server the person runs on this computer or their home network, at an address they typed in: Node sockets straight to it, never `net`, which a proxy or the tunnel's front would carry elsewhere.
        localFetch: createLocalRpcFetch(),
        // The hashing of Swarm chunks, off the thread every protocol is served on. A thread runs the self-contained script the main build puts here as a string.
        chunkChecks: new ChunkCheckPool({ spawn: () => new Worker(__ORIVON_CHUNK_CHECK_WORKER__, { eval: true, name: 'orivon chunk check' }), log: (line) => { console.error(`[verifier] ${line}`) } })
      })
      host.then(
        (running) => { post({ type: 'listening', fingerprint: running.fingerprint }) },
        (error: unknown) => { post({ type: 'failed', stage: (error as { code?: unknown }).code === 'EADDRINUSE' ? 'listen' : 'start', message: errorText(error) }) }
      )
      return
    }
    if (message.type === 'node') {
      host?.then((running) => { running.node(message) }, () => {})
      return
    }
    if (message.type === 'ipfs-lookup') {
      host?.then((running) => { running.ipfsLookup(message.allowed) }, () => {})
      return
    }
    if (message.type === 'name-schemes') {
      host?.then((running) => { running.nameSchemes(message.schemes) }, () => {})
      return
    }
    if (message.type === 'load-order') {
      readers?.forget()
      host?.then((running) => { running.loadOrder(message.order) }, () => {})
      return
    }
    if (message.type === 'eth-providers') {
      host?.then((running) => { running.ethProviders(message.providers) }, () => {})
      return
    }
    if (message.type === 'name-resolvers') {
      host?.then((running) => { running.nameResolvers(message.resolvers) }, () => {})
      return
    }
    if (message.type === 'name-paths') {
      paths?.set(message.paths)
      host?.then((running) => { running.namePaths(message.paths) }, () => {})
      return
    }
    if (message.type === 'requests-carried') {
      road?.set(message.carried)
      return
    }
    if (message.type === 'tunnel-answered') {
      host?.then((running) => { running.tunnelAnswered(message.route) }, () => {})
      return
    }
    if (message.type === 'tunnel-forgotten') {
      host?.then((running) => { running.tunnelForgotten(message.route) }, () => {})
      return
    }
    if (message.type === 'protocol-schemes') {
      readers?.forget()
      host?.then((running) => { running.protocolSchemes(message.schemes) }, () => {})
      return
    }
    if (message.type === 'code-reply') {
      host?.then((running) => { running.codeReply(message) }, () => {})
      return
    }
    if (message.type === 'gather-reply') {
      host?.then((running) => { running.gatherReply(message) }, () => {})
      return
    }
    if (message.type === 'protocol-reply') {
      host?.then((running) => { running.protocolReply(message) }, () => {})
      return
    }
    if (message.type === 'call-progress') {
      host?.then((running) => { running.callProgress(message) }, () => {})
      return
    }
    if (message.type === 'checkpoint-given') {
      host?.then((running) => { running.checkpointGiven(message) }, () => {})
      return
    }
    if (message.type === 'cancel') {
      requests.cancel(message.id)
      return
    }
    if (message.type === 'shell-serves') {
      const { seq } = message
      host?.then((running) => {
        running.shell(message)
        if (seq !== undefined) post({ type: 'shell-serves-applied', seq })
      }, () => {})
      return
    }
    if (message.type === 'relay-head' || message.type === 'relay-body' || message.type === 'relay-end' || message.type === 'relay-error') {
      host?.then((running) => { running.shell(message) }, () => {})
      return
    }
    if (message.type === 'address-answer') {
      relayed?.receive(message)
      return
    }
    if (message.type === 'reader-word-answer') {
      readers?.receive(message)
      return
    }
    const { id, request } = message
    if (host === undefined) {
      post({ type: 'reply', id, ok: false, message: 'the verifier host has not been started' })
      return
    }
    const started = host
    requests.serve(id, async (signal) => await (await started).answer(request, signal), post)
  })
}

main()
