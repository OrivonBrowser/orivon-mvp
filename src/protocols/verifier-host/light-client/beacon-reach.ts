// Whether the first beacon server can be reached, as learned over more than one start: one found unreachable is held back
// (asked after the others) and tried again beside the sync, so that a second start does not pay for it. One that stops part way
// through a long answer (`rpc-failover.ts`'s `cuts`) is remembered too, and a short answer from it takes nothing back. It is told
// to main only when another server answered, so that a computer with no network says nothing of any server. A person's own
// beacon server is alone in the list, and nothing is learned of it.

import type { WebFetch } from '../egress.js'
import type { FromHost, LightClientConfig } from '../protocol.js'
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

export function firstBeaconReach (servers: readonly string[], config: Pick<LightClientConfig, 'consensusSilent' | 'consensusCut'>, report: (message: FromHost) => void): BeaconReach {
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
