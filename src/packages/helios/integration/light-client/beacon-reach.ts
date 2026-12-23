// Whether the first beacon server can be reached, as learned over more than one start: one found unreachable is held back
// (asked after the others) and tried again beside the sync, so that a second start does not pay for it. It is told to the page
// only when another server answered, so that a computer with no network says nothing of any server. A person's own beacon
// server is alone in the list, and nothing is learned of it.

import { maskEndpoint } from '../../../../protocols/servers/endpoint-mask.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import type { LightClientNetwork } from '../chain-params.js'
import { failoverBeacon } from './beacon-failover.js'
import type { LightClientPace } from './pace.js'
import type { LightClientConfig, LightClientReport } from './protocol.js'

/** A request small enough to try a server with, and one the light client makes anyway. */
const PROBE_PATH = '/eth/v1/beacon/light_client/finality_update'
const PROBE_TIMEOUT_MS = 15_000

export interface BeaconReach {
  /** How one request to `server` ended, `undefined` for a good answer. */
  readonly note: (server: string, problem: string | undefined) => void
  readonly heldBack: (server: string) => boolean
  /** Asks a held-back server once, so that it takes its place again as soon as it answers. Never rejects. */
  readonly tryAgain: (fetch: WebFetch) => Promise<void>
}

export function firstBeaconReach (servers: readonly string[], config: Pick<LightClientConfig, 'consensusSilent'>, report: (message: LightClientReport) => void): BeaconReach {
  const first = servers[0]!
  const several = servers.length > 1
  let held = several && config.consensusSilent === true
  let failed = false
  /** Whether another server has answered since any last failed: an outrun server is heard of after the one that outran it. */
  let another = false
  let told = held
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
      // A status, or a body that will not do, is still an answer: the server was reached.
      const reached = problem === undefined || problem.startsWith('answered')
      if (server === first) {
        if (reached) answered()
        else failed = true
      } else another = reached
      if (failed && another) tell(true)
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
  readonly config: Pick<LightClientConfig, 'consensusSilent'>
  readonly report: (message: LightClientReport) => void
  readonly network: LightClientNetwork
  /** Hears how each server's request ended, `undefined` for a good answer. */
  readonly note: (server: string, problem: string | undefined) => void
}

/** The fetch Helios's beacon requests take (`beacon-failover.ts`), with what is learned of the first server's reach held to and kept. */
export function reachingBeacon ({ servers, name, fetch, pace, config, report, network, note }: ReachingBeaconDeps): { readonly viaConsensus: WebFetch, readonly reach: BeaconReach } {
  const reach = firstBeaconReach(servers, config, report)
  const cooled = (server: string, why: string, forMs: number): void => {
    const others = servers.length > 1 ? `; the others are asked first for ${String(Math.ceil(forMs / 1000))} s` : ''
    console.error(`[verifier] a beacon server (${maskEndpoint(server)}) ${why}${others}`)
  }
  const viaConsensus = failoverBeacon(servers, name, fetch, pace.beaconSilenceMs, cooled, (server, problem) => {
    note(server, problem)
    reach.note(server, problem)
  }, network, {
    hedgeAfterMs: pace.beaconHedgeMs,
    heldBack: reach.heldBack,
    hedged: (leader, next) => { console.error(`[verifier] a beacon server (${maskEndpoint(leader)}) has sent nothing for ${String(pace.beaconHedgeMs / 1000)} s; ${maskEndpoint(next)} is asked too`) }
  })
  return { viaConsensus, reach }
}
