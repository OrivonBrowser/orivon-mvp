// What the announcer needs of the router and of the node's start to tell who can open the sites, and to send a node that cannot punch back to listening. `src/main/index.ts` fills it from the publish port
// (`../verifier/publish-port.ts`); a unit test fills it by hand.

import type { MappingState, PunchFailure } from '../../protocols/ipfs-node/reach.js'

/** What the announcer needs of the router and the node to tell who can open the sites. */
export interface ReachSource {
  /** Where the router stands. */
  readonly mapping: () => MappingState
  /** Whether the node follows a tunnel. */
  readonly tunnel: () => boolean
  /** Whether the node has run long enough for its peers' answers to count. */
  readonly settled: () => boolean
  /** The TCP port the node listens on, when it has one: what the sheet tells the person to forward by hand. */
  readonly port: () => number | undefined
  /** How the node was last started to be reached: on the router's port, by punching a hole, or neither. For the report. */
  readonly via?: () => 'port' | 'punch' | 'none'
  /** Whether a hole is punched when the router maps no port. False when absent. */
  readonly punchable?: () => boolean
  /** The node said punching cannot work: it is started again to listen on its port, once per cause. True when it is on its way. False when absent. */
  readonly punchFailed?: (cause: PunchFailure) => boolean
  /** Why the node was sent back from punching to listening in this run, or none. For the report. */
  readonly fellBack?: () => PunchFailure | 'none'
}

/** Asks the source to send the node back to listening: true when it is on its way. A source that does not offer it, or throws, changes nothing: the answer that said so is read as it was. */
export function sendBack (reach: ReachSource | undefined, cause: PunchFailure): boolean {
  try {
    return reach?.punchFailed?.(cause) === true
  } catch (error) {
    console.error('[ipfs-announce] sending the node back to listening failed:', error)
    return false
  }
}
