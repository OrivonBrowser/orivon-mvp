// What answers one network's reads in the page: a Helios light client that starts at the first call and is given back after it has been idle for a while, so a person who never reads
// Ethereum pays nothing for it and a host that sleeps holds no client. The client is the verifier's (`light-client/light-client.ts`) run over the page's own `fetch`: its requests
// leave through the broker as any request of this page does, so the declaration's patterns bound them. Nothing here proves anything: an answer is proven when the client says it is.
import type { Eip1193Provider } from '../../../protocols/resolution/eth-net-selection.js'
import { allowlisted } from '../../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../../protocols/gateways/allowlisted-fetch.js'
import type { EthSource } from './eth-rpc.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { startHeliosLightClient } from './light-client/light-client.js'
import { lightClientPaceOn } from './light-client/pace.js'
import type { LightClientPace } from './light-client/pace.js'
import { DIRECT_ROUTE } from '../../../protocols/route-pace.js'
import type { RoutePace } from '../../../protocols/route-pace.js'
import { GNOSIS_IDLE_MS, NO_CHECKPOINT, serversNamedBy } from './light-client/protocol.js'
import type { LightClientReport, LightClientConfig, LightClientState } from './light-client/protocol.js'
import type { ClientFactory } from './light-client/client-factories.js'
import type { LightClient } from './light-client/protocol.js'
import { createCcipRequest } from './ccip.js'
import { SERVERS, checkpointsOf } from './checkpoints.js'
import type { CheckpointReading, CheckpointStore, HeliosNetwork, NetworkServers } from './checkpoints.js'
import { gnosisCheckpoints } from './gnosis-checkpoints.js'
import type { ChainFactsNotes } from './facts-report.js'
import { ServersWaiting } from './servers.js'
import type { ServersInUse } from './servers.js'
import type { ServerNotes } from './server-report.js'
import type { ClockLead } from './light-client/clock.js'
import type { ServerCounts, ServerOutcome } from './light-client/server-tally.js'

/** Without a request for this long a client is stopped and its memory given back. The next request starts it again from the newest checkpoint it kept. */
export const IDLE_MS = 10 * 60_000
/** The longest wait between two tries of a test network's client that failed to start: its consensus server bootstraps a checkpoint for about a minute in every epoch. */
const TESTNET_RETRY_MS = 30_000
/**
 * Gnosis Chain's client asks a server every five second slot for as long as it runs, so it is stopped after `GNOSIS_IDLE_MS` without a read, sooner than Ethereum's. The first read waits for it to
 * sync within the read's own deadline, for at most `GNOSIS_SYNC_WAIT_MS` (the checkpoint is fetched first, then the sync takes a few seconds); a start that fails answers the waiting read with its
 * reason at once, and the tries go on behind it.
 */
const GNOSIS_SYNC_WAIT_MS = 20_000

export interface ChainSourceDeps {
  readonly network: HeliosNetwork
  /** The page's `fetch`, as the browser gave it, before the light client puts its own in front. */
  readonly fetch: WebFetch
  readonly store: CheckpointStore
  readonly now?: () => number
  readonly idleMs?: number
  /** Makes the clients of a chain whose build is not the one the verifier's light client knows: Gnosis Chain's, loaded from the package's own files (`gnosis-build.ts`). */
  readonly factory?: ClientFactory
  /** Starts a client; the verifier's, unless a test stands one in. */
  readonly start?: typeof startHeliosLightClient
  /**
   * The servers a client started now asks, read at each start: the person's choice for Ethereum, which waits for a carry that has not ended. Absent, the network's own are asked (Orivon's).
   * It rejects with `ServersWaiting` when nothing may be asked yet, and the call is then answered `unavailable` with its words.
   */
  readonly servers?: () => Promise<ServersInUse>
  /** True when the person asked for a page since the last call: the wait after a failed checkpoint fetch ends (`asked.ts`). */
  readonly asked?: () => Promise<boolean>
  /** True when the person signed in to the system's proxy since the last call: a failed checkpoint fetch or client is tried again at once. */
  readonly signedIn?: () => Promise<boolean>
  /** The pace of the route the page's requests travel, asked before a client starts; absent, a direct connection's. */
  readonly route?: () => Promise<RoutePace>
  /** Told each state the client reports of itself, and `off` when it is given back: what the page says of how the package stands is made from it. */
  readonly onState?: (state: LightClientState) => void
  /** Told which servers each client was started on and how each attempt at an execution server ended, for the bug report (`server-report.ts`). */
  readonly notes?: ServerNotes
  /** Told the client's states, its servers' counts and what the checkpoint fetches heard, for the bug report (`facts-report.ts`). */
  readonly facts?: ChainFactsNotes
  /** A test build's stand-ins for the checkpoint's servers and the release's age (`test-seam.ts`); Ethereum's own network only. */
  readonly test?: { readonly beaconApis?: readonly string[], readonly rootApis?: readonly string[], readonly shippedAgeDays?: number, readonly shippedRoot?: string }
}

/** The source of one network, and the way to give its client back at once (the person changed the servers). */
export type ChainSource = EthSource & { readonly release: () => void, readonly hurry: () => void, readonly checkpointReading: () => CheckpointReading }

/** `fetch` with a connection of its own for each request: the page's `fetch` neither takes one from its pool nor leaves one there for a request that says so, whatever route carries it. */
const oneConnection = (fetch: WebFetch): WebFetch => async (url, init) => await fetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), connection: 'close' } })

export function createChainSource (deps: ChainSourceDeps): ChainSource {
  const { network, fetch, store } = deps
  const now = deps.now ?? Date.now
  const gnosis = network === 'gnosis'
  const idleMs = deps.idleMs ?? (gnosis ? GNOSIS_IDLE_MS : IDLE_MS)
  const start = deps.start ?? startHeliosLightClient
  /** The servers the running client was started with; the checkpoint's voices follow them. */
  let chosen: ServersInUse | undefined
  const serversNow = (): NetworkServers & { readonly sole?: boolean } => ({ ...(chosen ?? SERVERS[network]), sole: chosen?.own.consensus === true })
  const ownRoles = (): { readonly execution: boolean, readonly consensus: boolean } => chosen?.own ?? { execution: false, consensus: false }
  const told = {
    heard: (place: number, outcome: ServerOutcome) => { deps.facts?.checkpointServer(place, outcome, ownRoles()) },
    onLead: (lead: ClockLead) => { deps.facts?.lead(lead) }
  }
  /** The route as last asked; a client and its checkpoint fetches are paced by it. */
  let route: RoutePace = DIRECT_ROUTE
  const checkpoints = network === 'gnosis'
    ? gnosisCheckpoints({ fetch, now, servers: serversNow, route: () => route, ...told })
    : checkpointsOf({ network, fetch, store, now, servers: serversNow, route: () => route, ...told, ...(deps.test === undefined ? {} : { test: deps.test }) })
  /** A client is made for a read that waits on it, so it starts at once on every route. */
  const paceNow = (): LightClientPace => ({
    ...lightClientPaceOn(route),
    startAfterMs: 0,
    ...(gnosis ? { syncWaitMs: route.firstWait(GNOSIS_SYNC_WAIT_MS) } : {}),
    ...(network === 'mainnet' ? {} : { maxRetryMs: TESTNET_RETRY_MS })
  })

  let running: Promise<LightClient> | undefined
  let state: LightClientState = { state: 'starting' }
  let idle: ReturnType<typeof setTimeout> | undefined

  const setState = (next: LightClientState): void => {
    state = next
    deps.onState?.(next)
    deps.facts?.state(next)
  }

  const report = (message: LightClientReport, consensusRpc: string, servers?: (counts: readonly ServerCounts[]) => void): void => {
    if (message.type === 'status') {
      setState(message.status)
      if (message.status.state === 'failed' && message.status.bootstrapMissing === true) checkpoints.bootstrapMissing()
    } else if (message.type === 'checkpoint') checkpoints.note(message.root, message.timestamp)
    else if (message.type === 'server') deps.notes?.outcome(message.problem)
    else if (message.type === 'beacon-reach') {
      // Ethereum's own network only: the other chains' first servers are not remembered.
      if (network === 'mainnet') {
        store.saveBeaconSilent(consensusRpc, message.silent)
        if (message.cut === true) store.saveBeaconCut(consensusRpc)
      }
    } else servers?.(message.servers)
  }

  const ensure = async (): Promise<LightClient> => {
    clearTimeout(idle)
    if (running !== undefined && state.state === 'failed' && await deps.signedIn?.() === true) {
      checkpoints.proxyAnswers?.()
      void running?.then((client) => { client.retryNow?.(true) }, () => {})
    }
    running ??= (async () => {
      try {
        chosen = deps.servers === undefined ? undefined : await deps.servers()
      } catch (error) {
        throw error instanceof ServersWaiting ? new ResolutionError('unavailable', error.message) : error
      }
      route = await deps.route?.() ?? route
      const using = chosen ?? SERVERS[network]
      if (chosen !== undefined) deps.notes?.chosen({ kind: chosen.own.execution || chosen.own.consensus ? 'custom' : 'orivon', own: chosen.own.execution ? chosen.executionRpcs.length : 0, beacon: chosen.own.consensus })
      // Gnosis Chain's client is given no checkpoint of the release's: it asks for one at each start and each retry (`renew`), and fails closed when none can be had.
      let checkpoint: string
      try {
        if (!gnosis && await deps.asked?.() === true) checkpoints.hurry?.()
        if (await deps.signedIn?.() === true) checkpoints.proxyAnswers?.()
        checkpoint = gnosis ? NO_CHECKPOINT : await checkpoints.start()
      } finally {
        deps.facts?.changed()
      }
      const own = chosen?.own
      // A lead measured for the checkpoint is the client's from the start, so a clock set wrong does not cost its first poll.
      const lead = checkpoints.clockLeadMs?.()
      const config: LightClientConfig = {
        executionRpcs: using.executionRpcs,
        ...(using.logRpcs === undefined || using.logRpcs.length === 0 ? {} : { logRpcs: using.logRpcs }),
        consensusRpc: using.consensusRpc,
        checkpoint,
        ...(lead !== undefined && lead !== 0 ? { clockLeadMs: lead } : {}),
        // A test build's stand-in beacon servers stand alone.
        ...(using.consensusFallbackRpcs === undefined || using.consensusFallbackRpcs.length === 0 || deps.test?.beaconApis !== undefined ? {} : {
          consensusFallbackRpcs: using.consensusFallbackRpcs,
          ...(network === 'mainnet' && store.beaconSilent(using.consensusRpc) ? { consensusSilent: true as const } : {}),
          ...(network === 'mainnet' && store.beaconCut(using.consensusRpc) ? { consensusCut: true as const } : {})
        }),
        ...(own !== undefined && (own.execution || own.consensus) ? { ownServers: own } : {}),
        ...(network === 'mainnet' ? {} : { network })
      }
      const servers = deps.facts?.client(ownRoles())
      // A server is trusted for availability alone: a redirect would send the client's requests wherever it said, this computer included.
      const toServers = (send: WebFetch): WebFetch => allowlisted(serversNamedBy(config), send, 'the light client')
      return start(config, toServers(fetch), (message) => { report(message, using.consensusRpc, servers) }, 'direct', paceNow(), network === 'mainnet' ? async () => await checkpoints.retry() : async () => await checkpoints.renew(), deps.factory, toServers(oneConnection(fetch)))
    })()
    const mine = running
    try {
      return await mine
    } catch (error) {
      // A start given back meanwhile has had its place taken: only its own entry is cleared.
      if (running === mine) running = undefined
      throw error
    }
  }

  /** Gives the client back now: its memory goes, and the next call starts another. */
  const release = (): void => {
    clearTimeout(idle)
    const ended = running
    running = undefined
    setState({ state: 'off' })
    void ended?.then(async (client) => { await client.stop?.() }, () => {})
  }

  /** Gives the client back once nothing has asked for it for `idleMs`. A request that starts before then takes the timer back. */
  const rest = (): void => {
    clearTimeout(idle)
    idle = setTimeout(release, idleMs)
  }

  const through = (pick: (client: LightClient) => Eip1193Provider): Eip1193Provider => ({
    request: async (args) => {
      const client = await ensure()
      try {
        return await pick(client).request(args)
      } finally {
        rest()
      }
    }
  })

  return {
    provider: through((client) => client.provider),
    servers: through((client) => client.serverReads),
    status: () => state,
    // Gnosis Chain follows no offchain lookup: a call is told not to follow one (`ccipRead` false), and answers its revert data.
    ccipRequest: gnosis ? async () => { throw new ResolutionError('unavailable', 'Gnosis Chain follows no offchain lookup') } : createCcipRequest(fetch),
    by: 'helios',
    release,
    hurry: () => {
      checkpoints.hurry?.()
      void running?.then((client) => { client.retryNow?.(true) }, () => {})
    },
    checkpointReading: checkpoints.reading
  }
}
