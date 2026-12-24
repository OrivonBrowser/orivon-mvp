// Whether the first beacon server can be reached, as learned over more than one start: one found unreachable is held back
// (asked after the others) and tried again beside the sync, so that a second start does not pay for it. One that stops part way
// through a long answer (`rpc-failover.ts`'s `cuts`) is remembered too, and a short answer from it takes nothing back. It is told
// to the page only when another server answered, so that a computer with no network says nothing of any server. A person's own
// beacon server is alone in the list, and nothing is learned of it.

import { maskEndpoint } from '../../../../protocols/servers/endpoint-mask.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import type { LightClientNetwork } from '../chain-params.js'
import { failoverBeacon } from './beacon-failover.js'
import { readClocks } from './clock.js'
import type { LightClientPace } from './pace.js'
import type { LightClientConfig, LightClientReport } from './protocol.js'
import { CUT_SHORT, NO_ANSWER } from './rpc-failover.js'

/** A request small enough to try a server with, and one the light client makes anyway. */
const PROBE_PATH = '/eth/v1/beacon/light_client/finality_update'
const PROBE_TIMEOUT_MS = 15_000

export interface BeaconReach {
  /** How one request to `server` ended, `undefined` for a good answer. */
  readonly note: (server: string, problem: string | undefined) => void
  /** A long answer of `server` arrived to its end. */
  readonly arrivedWhole: (server: string) => void
  readonly heldBack: (server: string) => boolean
  /** Whether this network lets no long answer through: every server stopped part way, or some did and the rest, while a short answer still came through (`cutConfirmed`), sent nothing. */
  readonly allCut: () => boolean
  /** Whether it looks so and a short answer has to say that the network is there: some stopped part way and the rest sent nothing. */
  readonly mayBeCut: () => boolean
  readonly cutConfirmed: () => void
  /** The computer is back online, perhaps elsewhere: what was cut short says nothing of this network. */
  readonly networkBack: () => void
  /** Asks a held-back server once, so that it takes its place again as soon as it answers. Never rejects. */
  readonly tryAgain: (fetch: WebFetch) => Promise<void>
}

export function firstBeaconReach (servers: readonly string[], config: Pick<LightClientConfig, 'consensusSilent' | 'consensusCut'>, report: (message: LightClientReport) => void): BeaconReach {
  const first = servers[0]!
  const several = servers.length > 1
  let held = several && config.consensusSilent === true
  let failed = false
  /** Whether another server has answered since any last failed: an outrun server is heard of after the one that outran it. */
  let another = false
  let told = held
  const cut = new Set<string>()
  /** Servers whose last request brought nothing: one that sends its answer in large pieces shows nothing of an answer that is cut. */
  const mute = new Set<string>()
  let toldCut = config.consensusCut === true
  const tell = (silent: boolean): void => {
    if (!several || told === silent) return
    told = silent
    report({ type: 'beacon-reach', silent })
  }
  const answered = (): void => {
    held = false
    failed = false
    another = false
    tell(false)
  }
  return {
    note: (server, problem) => {
      if (problem === CUT_SHORT) cut.add(server)
      if (problem === NO_ANSWER) mute.add(server)
      else mute.delete(server)
      // A status, a body that will not do, or part of one is still an answer: the server was reached.
      const reached = problem === undefined || problem === CUT_SHORT || problem.startsWith('answered')
      if (server === first) {
        if (reached) answered()
        else failed = true
      } else another = reached
      if (failed && another) tell(true)
    },
    arrivedWhole: (server) => {
      cut.delete(server)
      if (server === first || !cut.has(first) || toldCut) return
      toldCut = true
      report({ type: 'beacon-reach', silent: false, cut: true })
    },
    allCut: () => several && cut.size === servers.length,
    mayBeCut: () => several && cut.size > 0 && cut.size < servers.length && servers.every((server) => cut.has(server) || mute.has(server)),
    cutConfirmed: () => { for (const server of mute) cut.add(server) },
    networkBack: () => {
      cut.clear()
      mute.clear()
    },
    heldBack: (server) => held && server === first,
    tryAgain: async (fetch) => {
      if (!held) return
      try {
        const response = await fetch(`${first.replace(/\/$/, '')}${PROBE_PATH}`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
        await response.body?.cancel()
        answered()
      } catch {
        // Still unreachable: what is remembered of it runs out by itself.
      }
    }
  }
}

export interface ReachingBeaconDeps {
  readonly servers: readonly string[]
  /** The one address Helios knows the beacon server as. */
  readonly name: string
  readonly fetch: WebFetch
  readonly pace: Pick<LightClientPace, 'beaconSilenceMs' | 'beaconHedgeMs'>
  readonly config: Pick<LightClientConfig, 'consensusRpc' | 'executionRpcs' | 'consensusSilent' | 'consensusCut'>
  readonly report: (message: LightClientReport) => void
  readonly network: LightClientNetwork
  /** Hears how each server's request ended, `undefined` for a good answer. */
  readonly note: (server: string, problem: string | undefined) => void
  /** Hears that this network lets no long answer through, so that nothing the client waits for can arrive. */
  readonly allCut: () => void
  /** Hears a finality update before Helios does, and whether the first server answered that request (`older-head.ts`). */
  readonly finality?: ((text: string, firstAnswered: boolean) => Promise<void>) | undefined
  /** `fetch` with a connection of its own for each request (`FailoverOptions.oneConnection`). */
  readonly oneConnection?: WebFetch | undefined
}

/** The fetch Helios's beacon requests take (`beacon-failover.ts`), with what is learned of the first server's reach held to and kept. */
export function reachingBeacon ({ servers, name, fetch, pace, config, report, network, note, allCut, finality, oneConnection }: ReachingBeaconDeps): { readonly viaConsensus: WebFetch, readonly reach: BeaconReach } {
  const reach = firstBeaconReach(servers, config, report)
  const cooled = (server: string, why: string, forMs: number): void => {
    const others = servers.length > 1 ? `; the others are asked first for ${String(Math.ceil(forMs / 1000))} s` : ''
    console.error(`[verifier] a beacon server (${maskEndpoint(server)}) ${why}${others}`)
  }
  let confirming = false
  /** The execution servers' answers to a question about the time are short: one that comes says the network is there, so what it stops is what is long. */
  const confirmCut = (): void => {
    if (confirming) return
    confirming = true
    // orivon:floating-ok -- `readClocks` never rejects
    void readClocks(config.executionRpcs, fetch).then(({ readings }) => {
      confirming = false
      if (readings.length === 0 || !reach.mayBeCut()) return
      reach.cutConfirmed()
      allCut()
    })
  }
  const viaConsensus = failoverBeacon(servers, name, fetch, pace.beaconSilenceMs, cooled, (server, problem) => {
    note(server, problem)
    reach.note(server, problem)
    if (reach.allCut()) allCut()
    else if (reach.mayBeCut()) confirmCut()
  }, network, {
    hedgeAfterMs: pace.beaconHedgeMs,
    heldBack: reach.heldBack,
    arrivedWhole: reach.arrivedWhole,
    ...(config.consensusCut === true && servers.length > 1 && { cutBefore: [config.consensusRpc] }),
    ...(oneConnection !== undefined && { oneConnection }),
    finality,
    hedged: (leader, next) => { console.error(`[verifier] a beacon server (${maskEndpoint(leader)}) has sent nothing for ${String(pace.beaconHedgeMs / 1000)} s; ${maskEndpoint(next)} is asked too`) }
  })
  return { viaConsensus, reach }
}
