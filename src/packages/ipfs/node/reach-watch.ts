// What the node's page says, as its standing condition `reach`, when visitors cannot open what it announces or names: while it holds a root or a name (`told.holds()`), it looks at where the node stands in being
// reached every 15 seconds, reads the answer as `reachOf` does, and states the reason in words while no visitor can dial this computer. The condition is cleared once the node can be reached, once the person no longer
// keeps published sites announced or has no way to be reached, and once the page holds nothing. A node that says punching a hole cannot work is started again to listen on its port, once: whoever holds the node
// does that (`fallBack`), and the looks that follow read it again, so a reason that only the hole explains is the one stated. It waits on the node and the clock, never on a call of a site, and nothing it does fails one.
// It does not start the node: a node that is not running says nothing (`reachNow` answers none), and the condition stays as it was. Durable: the node's answer, the clock and the host come in.
import { punchFailureOf, reachOf } from '../../../protocols/ipfs-node/reach.js'
import type { MappingState, NodeReach, PunchFailure, Reach, Unreachable } from '../../../protocols/ipfs-node/reach.js'

/** The id the page states the matter under: the integration's fourth and last id, after `node`, `port` and `earlier-node`. */
export const REACH_CONDITION_ID = 'reach'
/** How often the node's reach is looked at while the page holds something. */
export const REACH_EVERY_MS = 15_000
/** What every statement begins with: the person reads who is affected, then why. */
const OPEN = 'Visitors cannot open this site now'

/** Why, in the words that follow `OPEN` (the whole line is one of at most 80 characters). */
const WHY: Readonly<Record<Unreachable, string>> = {
  'no-port-mapping': 'your router opens no port',
  'router-not-public': 'your router\'s address is private',
  blocked: 'something blocks the port it opened',
  tunnel: 'the tunnel opens no port',
  'symmetric-nat': 'your router changes port per visitor',
  'no-public-relay': 'no public relay answered'
}

/** The words the condition states for `reason`. */
export const reachWords = (reason: Unreachable): string => `${OPEN}: ${WHY[reason]}`

export interface ReachWatchDeps {
  /** Whether the page holds a root it announces or a name it keeps. */
  readonly holds: () => boolean
  /** Whether the person keeps published sites announced. */
  readonly announcing: () => boolean
  /** Whether the person has named a relay, and whether the router may be asked for a port: the two ways to be reached. */
  readonly relaySet: () => boolean
  readonly portOpens: () => boolean
  readonly mapping: () => MappingState
  /** Whether the node has run long enough for its peers' answers to count. */
  readonly settled: () => boolean
  /** What the node says of being reached, or none when it cannot say (it is not running, or does not answer). Never starts it. */
  readonly reachNow: () => Promise<NodeReach | undefined>
  /** The node said punching cannot work: whoever holds it starts it again to listen on its port. True when that is under way. */
  readonly fallBack: (cause: PunchFailure) => boolean
  /** `orivonIntegration.condition`. */
  readonly condition: (id: string, words?: string, options?: { readonly standing?: boolean }) => void
  /** Records the reading for the report. */
  readonly record?: (reading: Reach) => void
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (timer: unknown) => void
  readonly log?: (line: string) => void
}

export interface ReachWatch {
  /** Looks once, after the look before it ends. Never rejects. */
  readonly tick: () => Promise<void>
  /** Looks now and then every `REACH_EVERY_MS`; returns the stop, which also clears what the page stated. */
  readonly watch: () => () => void
  /** The reason the page states now, or none. */
  readonly stating: () => Unreachable | undefined
}

export function createReachWatch (deps: ReachWatchDeps): ReachWatch {
  const log = deps.log ?? (() => {})
  const setTimer = deps.setTimer ?? ((callback: () => void, ms: number) => setInterval(callback, ms))
  const clearTimer = deps.clearTimer ?? ((timer: unknown) => { clearInterval(timer as ReturnType<typeof setInterval>) })
  let stated: Unreachable | undefined
  /** The cause the node was sent back to listening for, once. */
  let fellFor: PunchFailure | undefined
  let running: Promise<void> | undefined

  const clear = (): void => {
    if (stated === undefined) return
    stated = undefined
    deps.condition(REACH_CONDITION_ID)
  }
  const state = (reason: Unreachable): void => {
    if (stated === reason) return
    stated = reason
    deps.condition(REACH_CONDITION_ID, reachWords(reason), { standing: true })
  }

  async function look (): Promise<void> {
    if (!deps.holds() || !deps.announcing() || !(deps.relaySet() || deps.portOpens())) {
      clear()
      fellFor = undefined
      return
    }
    const answer = await deps.reachNow()
    if (answer === undefined) return
    const reading = reachOf({ announcing: true, tunnel: false, relay: deps.relaySet(), mapping: deps.mapping(), reachable: answer.reachable, punch: answer.punch, settled: deps.settled() })
    deps.record?.(reading)
    const cause = punchFailureOf(answer.punch)
    if (fellFor === undefined && cause !== undefined && deps.fallBack(cause)) {
      fellFor = cause
      log('[ipfs-reach] punching cannot work here: the node listens on its port instead')
      return
    }
    if (reading.reach === 'unreachable') {
      // After a fall back to listening, the router's two readings of a node that listens on a port nothing forwards say what the hole's reason already would: the hole's is the one stated.
      state(fellFor !== undefined && (reading.reason === 'no-port-mapping' || reading.reason === 'router-not-public') ? fellFor : reading.reason)
      return
    }
    // A node that has not decided yet changes nothing: what was stated stands until it says it can be reached or cannot.
    if (reading.reach !== 'checking') clear()
  }

  const tick = async (): Promise<void> => {
    // One look at a time: a second asked while one runs waits for it, so a slow node never queues looks behind each other.
    running = (running ?? Promise.resolve()).then(look, look).catch((error: unknown) => { log(`[ipfs-reach] the look failed: ${error instanceof Error ? error.message : String(error)}`) })
    await running
  }

  return {
    tick,
    stating: () => stated,
    watch: () => {
      void tick()
      const timer = setTimer(() => { void tick() }, REACH_EVERY_MS)
      return () => {
        clearTimer(timer)
        clear()
      }
    }
  }
}
