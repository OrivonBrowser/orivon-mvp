// What an install needs of the host of a page it tests before anything of the integration is written (a page node, or a data source
// that runs as a page): a way to start the host over the pinned bundle and reach the page's functions through its channel, and a way to
// end it that clears everything it kept.
// Plain types: the pool of hosts and the channel behind them are wired where the install is (`../install/`).
import type { DataGatheringIntegration, NetworkNodeIntegration } from '../../contracts/index.js'
import type { ConformanceInvoke } from '../../standards/conformance.js'

/** An integration that runs as a page and answers the code it provides, which an install tests through a host of its own. */
export type PageIntegration = NetworkNodeIntegration | DataGatheringIntegration

/** One page to start for its tests. */
export interface NodeStart {
  /** The site that offers the page: the origin of its bundle. */
  readonly origin: string
  readonly declaration: PageIntegration
  /** The hash of the origin's bundle as it is pinned now, which the host serves and nothing else. */
  readonly bundleHash: string
}

export type StartedNode =
  | {
    readonly ok: true
    /** How the vectors of `code` reach the node: through its channel, with the code it reports kept. */
    readonly invokeFor: (code: string) => ConformanceInvoke
    /** Stops the host, waits for it to leave, and clears its session. Rejects when the host does not leave. */
    readonly end: () => Promise<void>
  }
  | { readonly ok: false, readonly reason: string }

export interface NodeHosting {
  /** Starts the host of `start.declaration` with no network and no grant, and resolves once its document is up. */
  readonly start: (start: NodeStart) => Promise<StartedNode>
}
