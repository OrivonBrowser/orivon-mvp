// What the Swarm package page is shown of the node the person named, and what an action on it answers. Nothing a node answered is in either, and the token never is. Types only: the page that keeps the node
// (`../../integration/own-node.ts`) writes them and the package's own page reads them.
import type { NodeKind } from '../ports.js'
import type { NodeRoad } from './address.js'

export interface OwnNodeView {
  readonly chosen: NodeKind
  readonly named: boolean
  /** The address as kept, for the person's own box. */
  readonly url: string | undefined
  /** The address as it may be shown anywhere else: a key-like part hidden. */
  readonly shown: string | undefined
  readonly road: NodeRoad | undefined
  readonly tokenKept: boolean
  /** Whether the token is still there after the browser restarts. */
  readonly tokenLasts: boolean
  readonly checking: boolean
  readonly words: string
}

export interface OwnNodeReply {
  readonly ok: boolean
  /** Fixed words: what happened, or why nothing changed. */
  readonly words: string
  readonly view: OwnNodeView
}
