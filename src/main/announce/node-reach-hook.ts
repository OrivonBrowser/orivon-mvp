// How core reads where the node it publishes through stands, without holding it: the package that owns the node (src/packages/ipfs/) says it each time the node's page reports, and answers when
// the announcer asks the node to listen instead of punching. Until then, and in a unit test, nothing is reported: the router is asked of nothing, no port is known and the node was not started
// to be reached. Core names no router and no node: it keeps what the announcer's `ReachSource` reads. The other way, core keeps the two things its announcer alone knows (the person's yes to
// publishing and whether the node holds something it announces), and the package lends them to the node's page.
import type { MappingState, PunchFailure } from '../../protocols/ipfs-node/reach.js'

/** What the node's page says of how the node is reached. */
export interface NodeReachReport {
  /** Where the router stands. */
  readonly mapping: MappingState
  /** How the node was last started to be reached. */
  readonly via: 'port' | 'punch' | 'none'
  /** Why the node was sent back from punching to listening in this run, or none. */
  readonly fellBack: PunchFailure | 'none'
  /** Whether a hole is punched when the router maps no port. */
  readonly punchable: boolean
  /** The TCP port the node listens on, when it has one. */
  readonly port: number | undefined
  /** Whether the node has run long enough for its peers' answers to count. */
  readonly settled: boolean
}

/** What core's announcer alone knows of publishing: how many yeses it took in this run (one each time an announce was allowed), and whether the node holds something it announces. */
export interface PublishingTold {
  readonly yes: number
  readonly held: boolean
}

let reported: NodeReachReport | undefined
let toListen: (cause: PunchFailure) => boolean = () => false
let told: PublishingTold = { yes: 0, held: false }

/** The package says what the node's page reported last. */
export function reportNodeReach (report: NodeReachReport | undefined): void {
  reported = report
}

/** What the node's page reported last, or undefined before it did. */
export function nodeReachReported (): NodeReachReport | undefined {
  return reported
}

/** The package says how the node is asked to listen on its port instead of punching a hole. */
export function setNodeToListen (ask: (cause: PunchFailure) => boolean): void {
  toListen = ask
}

/** Asks the node to listen on its port because punching cannot work here; true when it is on its way. */
export function askNodeToListen (cause: PunchFailure): boolean {
  try {
    return toListen(cause)
  } catch {
    return false
  }
}

/** The person said yes to publishing: an announce was allowed. */
export function sayPublishYes (): void {
  told = { ...told, yes: told.yes + 1 }
}

/** The node holds something it announces, or no longer does: what the announcer's hold of the node decides. */
export function sayNodeHolds (held: boolean): void {
  told = { ...told, held }
}

/** What core's announcer has said so far, for the package to lend the node's page. */
export function publishingTold (): PublishingTold {
  return told
}

/** Forgets the report, the way to ask and what was told; for a test. */
export function clearNodeReach (): void {
  reported = undefined
  toListen = () => false
  told = { yes: 0, held: false }
}
