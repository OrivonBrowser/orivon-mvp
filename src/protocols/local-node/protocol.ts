// What the shell and a local node's utility process say to each other over
// its parent port. Plain data only: it is structured-cloned.

import type { ProxyEntry } from '../../broker/route/proxy-upstream.js'

/** A file the build pins: its exact size and sha256, compiled into the app from the manifest. */
export interface PinnedFile {
  readonly name: string
  readonly bytes: number
  readonly sha256: string
}

export interface LocalNodeConfig {
  /** Which kind of node to run: the kind's `name`, which is also its resources folder (`swarm-node`). */
  readonly kind: string
  /** The loopback port the node's HTTP API listens on. */
  readonly apiPort: number
  /** Where the node keeps its identity and state; the only directory the component can reach. */
  readonly dataDir: string
  /** The directory holding the transpiled component. */
  readonly componentDir: string
  /** The component's name: its glue is `<name>.js`. */
  readonly componentName: string
  /** The files the component is made of, as pinned. The process reads each once and runs only bytes that match. */
  readonly files: readonly PinnedFile[]
  /** The DNS-over-HTTPS endpoints the node resolves names with before the system resolver, the same list the verifier uses. Absent or empty: the system resolver only. */
  readonly dohEndpoints?: readonly string[]
  /** What the person chose that the kind turns into arguments (the IPFS node's routing mode): plain strings, set by main, read by the kind. Absent for a kind with none. */
  readonly options?: Readonly<Record<string, string>>
  /**
   * Present when the node must reach the network through a tunnel and nothing else: every connection, datagram and name lookup
   * goes through the route main hands over on request (`route-ask`), and a node with no route has no network. Absent: the node
   * dials directly, as before.
   */
  readonly routed?: true
  /**
   * Present when the system may send connections through a proxy: every connection is opened the way main says the system sends it
   * (`way-ask`), no datagram leaves, and one main does not answer for is not made. Never beside `routed`.
   */
  readonly proxied?: true
  /** How far this computer's clock is behind the true time, in ms, negative when ahead, for the node's wall clock; absent: its own. */
  readonly clockLeadMs?: number
}

/** Where the SOCKS5 server that carries a routed node is, and how to sign in to it. Sent over the parent port only, never in an argument or a log line. */
export interface RouteEndpoint {
  readonly host: string
  readonly port: number
  readonly userId: string
  readonly password: string
}

/** Which way the system sends one connection. */
export type SystemWay =
  /** Outside any proxy: the system's first answer is DIRECT. */
  | { readonly kind: 'direct' }
  /** Through the first of `proxies` that can be reached. `isolate`: the proxy is one that keeps connections apart by their sign-in, so the node signs in with a name of its own. */
  | { readonly kind: 'proxies', readonly proxies: readonly ProxyEntry[], readonly isolate?: true }
  /** Not at all: the system gave no answer that can be followed, or the host is one that is never put to it. */
  | { readonly kind: 'refused' }

/** The longest realm a node asks main about: far past any a proxy names. */
export const MAX_SIGN_IN_REALM = 1_024

/** What a proxy that asks a node for a sign-in named: the proxy, the kind it asks for and the realm. */
export interface SignInAsk {
  readonly proxy: { readonly scheme: 'http' | 'https', readonly host: string, readonly port: number }
  readonly kind: 'basic' | 'digest'
  readonly realm: string
  /** The proxy offers a kind a browser takes first, so only an answer the browser already gave in this one is wanted. */
  readonly stronger?: true
  /** The answer it just refused, by its number. */
  readonly tried?: number
}

/** The person's answer for one proxy, numbered so that a refused one is told from the one that replaced it, and `taken` once that proxy has let Orivon through with it; or that there is none; or that theirs stands and the proxy refuses that one connection. */
export type SignInAnswer =
  | { readonly username: string, readonly password: string, readonly revision: number, readonly taken?: true }
  | { readonly none: 'unanswered' | 'stands' }

/** A `failed` message whose text is cut to what main accepts. */
export function failure (stage: FailureStage, message: string): FromNode {
  return { type: 'failed', stage, message: message.length > MAX_FAILURE_MESSAGE ? `${message.slice(0, MAX_FAILURE_MESSAGE - 1)}…` : message }
}

export type ToNode =
  | { readonly type: 'start', readonly config: LocalNodeConfig }
  /** The answer to a `route-ask`: where the route is now, or why there is none. */
  | { readonly type: 'route', readonly id: number, readonly endpoint?: RouteEndpoint, readonly refusal?: string }
  /** The route the node was given is gone (the tunnel's process restarted, or the system's proxy moved): ask again before the next connection. */
  | { readonly type: 'route-reset' }
  /** The answer to a `sign-in-ask`, which may be long in coming: a person gives it. Sent over the parent port only, never in an argument or a log line. */
  | { readonly type: 'sign-in', readonly id: number, readonly answer: SignInAnswer }
  /** The person's answers changed: a node drops those it keeps, and asks again when a proxy wants one. */
  | { readonly type: 'sign-in-renew' }
  /** The answer to a `way-ask`. */
  | { readonly type: 'way', readonly id: number, readonly way: SystemWay }
  /** The lead the node's wall clock carries from now on; 0 takes it back. */
  | { readonly type: 'clock', readonly leadMs: number }

/** How a node has been looking names up since it started: counts, flags and words only, never a name or an address. */
export interface NodeDnsReading {
  /** Whose answer the last lookup that got one used: DNS-over-HTTPS or this computer's DNS; null before the first. */
  readonly lastAnswer: 'secure' | 'system' | null
  /** How often `lastAnswer` moved from one to the other. */
  readonly changes: number
  /** This computer's answers dropped as wrong: an address that is not public, or a server with a certificate for another name. */
  readonly notPublic: number
  readonly wrongCertificate: number
  /** How much longer DNS-over-HTTPS is left alone after failing; 0 while it is not resting. */
  readonly restingMs: number
}

/** `port`: the API port was taken, so the next start needs another. */
export type FailureStage = 'artifact' | 'compile' | 'start' | 'run' | 'port'

/** The longest `failed.message` main accepts and the node sends. */
export const MAX_FAILURE_MESSAGE = 500

export type FromNode =
  /** The API answers; the node is not ready yet. */
  | { readonly type: 'listening' }
  /** Sent when the node's way of looking names up changes. */
  | { readonly type: 'dns', readonly reading: NodeDnsReading }
  /** A node that counts peers reports them as the count changes. */
  | { readonly type: 'peers', readonly count: number }
  /** Sent once, when the node's own readiness rule is met; `peers` is 0 for a node that does not count them. */
  | { readonly type: 'ready', readonly peers: number }
  | { readonly type: 'failed', readonly stage: FailureStage, readonly message: string }
  /** A routed node needs the route's address: main answers with a `route` message carrying the same `id`. */
  | { readonly type: 'route-ask', readonly id: number }
  /** A proxied node is about to connect to `host` and `port`: main answers with a `way` message carrying the same `id`. */
  | { readonly type: 'way-ask', readonly id: number, readonly host: string, readonly port: number }
  /** None of the peers the node dialled answered, as on a network that lets out only the web. */
  | { readonly type: 'no-peer-reached' }
  /** The system's proxy asks the node for a sign-in: main answers with a `sign-in` message carrying the same `id`. */
  | { readonly type: 'sign-in-ask', readonly id: number, readonly ask: SignInAsk }
  /** The node goes no further: the system's proxy asks for a sign-in nobody gave, or (`unsupported`) one of a kind the node cannot give. */
  | { readonly type: 'proxy-sign-in', readonly unsupported?: true }

/** What main knows about a node. */
export type LocalNodeState =
  | { readonly state: 'off', readonly reason?: string }
  /** `reason`: what seems to keep it from getting further. */
  | { readonly state: 'starting', readonly peers?: number, readonly reason?: string }
  | { readonly state: 'ready', readonly peers: number }
  | { readonly state: 'failed', readonly reason: string }

/** The environment variable a kind's setting is read from: `ORIVON_SWARM_NODE_DIR` for the kind `swarm-node` and the suffix `DIR`. */
export function envName (kind: string, suffix: string): string {
  return `ORIVON_${kind.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_${suffix}`
}
