// What an install needs of the host of an integration it tests before anything of it is written (a network node, a name resolver, a protocol, a page
// or a component, an Account, or a data source that runs as a page): a way to start the host over the pinned bundle and reach the integration's
// functions through its channel, and a way to end it that clears everything it kept.
// Plain types: the pool of hosts and the channel behind them are wired where the install is (`../install/`).
import type { AccountIntegration, AddressListIntegration, CryptoIntegration, DataGatheringIntegration, Integration, LinkSchemeIntegration, NameResolutionIntegration, NetworkNodeIntegration, PaymentIntegration, ProtocolIntegration } from '../../contracts/index.js'
import type { ConformanceInvoke } from '../../standards/conformance.js'
import type { StandardRegistryView } from '../../standards/registry.js'

/** What a node's host reads of its codes: which functions it provides and how long each may take. */
export type NodeRegistry = Pick<StandardRegistryView, 'lookup' | 'groupsFor' | 'functionsFor' | 'isCoreAnswered'>

/** An integration that an install tests through a host of its own: a network node, a name resolver or a protocol (each a page or a component), an Account, a Crypto, an Address list, a payment facilitator, a link scheme that reads its links in a page, or a data source that runs as a page. */
export type PageIntegration = NetworkNodeIntegration | NameResolutionIntegration | DataGatheringIntegration | AccountIntegration | CryptoIntegration | AddressListIntegration | PaymentIntegration | ProtocolIntegration | LinkSchemeIntegration

/** One call to a code of a network a test brings: the function and its arguments. It rejects when the network does not answer. */
export type CheckNetwork = (fn: string, args: readonly unknown[]) => Promise<unknown>

/** The networks a test brings to the host it starts, by the code the integration uses: the host is answered by them and by nothing of the person's. */
export type CheckNetworks = Readonly<Record<string, CheckNetwork>>

/** One integration to start for its tests. */
export interface NodeStart {
  /** The site that offers the page: the origin of its bundle. */
  readonly origin: string
  readonly declaration: PageIntegration
  /** The hash of the origin's bundle as it is pinned now, which the host serves and nothing else. */
  readonly bundleHash: string
  /** Where the node's codes are read from. Absent, the browser's own standards; an install gives it those with the ones the site defines in the same step. */
  readonly registry?: NodeRegistry | undefined
  /** The libraries the same install adds, which the node may link. */
  readonly libraries?: readonly Integration[] | undefined
  /** The host runs under the test principal of the origin and id, whose session is its own: it shares no principal, grant or stored state with the installed integration or with the site's own copy of it, and ending it clears nothing of theirs. Every check an install or an update makes sets it. */
  readonly underTest?: boolean | undefined
  /** What answers the codes the integration uses while it is tested: its vectors read the chain these describe. Absent, a code it uses goes to the browser's router and doors, which give a host with no grant nothing. */
  readonly networks?: CheckNetworks | undefined
}

export type StartedNode =
  | {
    readonly ok: true
    /** How the vectors of `code` reach the node: through its channel, with the code it reports kept. */
    readonly invokeFor: (code: string) => ConformanceInvoke
    /** Of the `groups` a declaration covers for `code`, the ones the node gave: a group it left out whole is the next provider's, and no vector of it is the node's to pass. */
    readonly answeredGroups?: (code: string, groups: readonly string[]) => Promise<readonly string[]>
    /** Stops the host, waits for it to leave, and clears its session. Rejects when the host does not leave. */
    readonly end: () => Promise<void>
  }
  /** `reason` is why the host did not start, in the words of the pool or the page; an install carries it into the refusal's detail. */
  | { readonly ok: false, readonly reason: string }

export interface NodeHosting {
  /** Starts the host of `start.declaration` with no grant, and resolves once its document is up: a page holds the network its declaration declares, every socket it opens refused before the broker is asked and by the broker as it refuses a running one's with nothing granted; a component's Worker holds none. */
  readonly start: (start: NodeStart) => Promise<StartedNode>
}
