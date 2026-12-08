// A local node on this computer, as the rest of the shell reaches it: ask for it (`ensure`), read what it is doing, and tell it the verifier host went to
// sleep. A node runs as an installed integration's page, which the browser neither starts nor stops (`page-node.ts` gives this shape over what the integration
// declared), so most of what a node of a process needed (`restart`, `hold`, `recycle`, `forget`) has nothing to do and answers as an idle node does.

import type { LocalNodeState } from '../../protocols/local-node/protocol.js'
import type { ProcessInfo } from './process-supervisor.js'

export interface LocalNodeSubsystem {
  /** A mount needs the node: starts it if need be, and answers once it is ready, has failed, is off, or has been given the time a mount can spare. */
  ensure: () => Promise<LocalNodeState>
  /** Stops the node and starts it again; answers as `ensure` does. A test build's stand-in has no process to restart. */
  restart: () => Promise<LocalNodeState>
  /** What the node is doing; off while nothing has asked for it. */
  state: () => LocalNodeState
  /** The node's process while it runs. */
  processInfo: () => ProcessInfo | undefined
  /** The node's API origin, `http://127.0.0.1:<port>`. */
  endpoint: () => string
  /** Stops the node and deletes what it kept (`kept`), once its process has exited. A node that never ran has nothing running to stop. */
  forget: () => Promise<void>
  /** The person's switch for the node changed: a node that must not run is stopped, and one that may is asked for as usual. */
  reconsider: () => void
  /** The verifier host went to sleep: nothing reads from the node, so it sleeps too, unless it is held. */
  verifierIdle: () => void
  /** Holds the node running while something is published from it (it outlives the ten minutes and the host's sleep), or releases it. Starts nothing. A test build's stand-in has no process to keep. */
  hold: (on: boolean) => void
  held: () => boolean
  /** What decides the node's arguments changed: it stops even when held, and a held node is started again with the new ones. */
  recycle: () => void
  /** Called whenever what `state` says may have changed; returns the unsubscribe. */
  onChange: (listener: () => void) => () => void
  /**
   * Called when the node's endpoint changed, because its port was taken: whoever fixed the old one in place (the
   * verifier host holds it for as long as it runs) starts afresh. Returns the unsubscribe.
   */
  onEndpointChange: (listener: () => void) => () => void
}
