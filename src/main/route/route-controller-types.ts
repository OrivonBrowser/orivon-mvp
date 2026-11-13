// The types a route controller is made with and made of: the sessions and web contents it is given, and what main supplies it. Types only; the controller is `route-controller.ts`.

import type { Session, WebContents } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import type { RouteHub } from './route-hub.js'
import type { NameRelayLink } from './name-relay/relay-link.js'

export type RouteSession = Pick<Session, 'setProxy' | 'closeAllConnections'>
/** What a proxy is set to: Electron's own shape. */
export type RouteProxyConfig = Parameters<RouteSession['setProxy']>[0]
/** `session` is compared by identity with the sessions prepared here, so it is only an object. */
export type RouteContents = Pick<WebContents, 'isDestroyed' | 'setWebRTCIPHandlingPolicy' | 'reload' | 'getType' | 'getURL'> & { readonly session: object }

/** The `login` event's parts that matter here, so a fake can drive it. */
export type RouteLoginListener = (
  event: { readonly preventDefault: () => void },
  info: { readonly isProxy: boolean, readonly host: string, readonly port: number },
  callback: (username?: string, password?: string) => void
) => void

export interface RouteControllerDeps {
  readonly hub: RouteHub
  readonly broker: () => Pick<Broker, 'dropOrigin'> | undefined
  readonly sessionFor: (partition: string) => RouteSession
  /** The partition the pages an app shows inside itself run in. */
  readonly embedPartition: (origin: string) => string
  readonly allContents: () => readonly RouteContents[]
  readonly onContentsCreated: (listener: (contents: RouteContents) => void) => void
  /** The listener must run before the sheet that asks the person about a proxy's challenge. */
  readonly onLogin: (listener: RouteLoginListener) => void
  /** Whether `origin` is an installed app, which has an embed session and reloads on a switch; any other origin is a website. Every origin is an app when this is left out. */
  readonly isApp?: (origin: string) => boolean
  /** How long one call into a session or the broker may take before the switch goes on without it. */
  readonly callTimeoutMs?: number
  /** The default session, which the shared tunnel identity always covers and the lookups about a website that follows the default go through. */
  readonly defaultSession?: () => RouteSession
  /** The host rules the sessions of the shared identity reach without the proxy besides this machine: the names the verifier answers for. */
  readonly sharedBypass?: () => string
  /** The host rules every session pointed at a front, and the requests made with no session, reach without it: the root-dot spelling of the names the verifier answers for, which the resolver rules refuse. */
  readonly rootDotBypass?: () => string
  /** Points the requests made with no session (a utility process's `net`, the runtime's own) at a proxy. */
  readonly setAppProxy?: (config: RouteProxyConfig) => Promise<void>
  /** Whether the session set its own proxy and answers for what it lets through, so the shared identity leaves it alone. */
  readonly ownProxy?: (session: RouteSession) => boolean
  /** The session that follows the system's proxy (one of the sessions `ownProxy` names): it is not held, it sends as the system does. */
  readonly followsSystem?: (session: RouteSession) => boolean
  /** The proxy rule that reaches nothing: a listener on this computer that Orivon holds and that accepts and closes. A port nothing is expected to answer on when left out. */
  readonly deadEnd?: () => string
  /** What a session that follows the system is set to, answered from memory: `{ mode: 'system' }` when left out. */
  readonly systemConfig?: () => RouteProxyConfig
  /** The composed script `systemConfig` answers with while the mirror holds one: the requests with no session take it too, and a session on it is told apart from one on a copy. */
  readonly composedConfig?: () => RouteProxyConfig | undefined
  /** The bridge's side of following the computer: whether a config points a session at it, whichever port it had, and how a session set to it is given its sign-in in advance (`system-follow.ts`, `around`). */
  readonly bridge?: { readonly is: (config: RouteProxyConfig) => boolean, readonly around: (session: RouteSession, config: RouteProxyConfig, change: () => Promise<void>) => Promise<void> }
  /** The proxy the start itself names: what the requests made with no session are pointed at where no composed script is held, in place of the system's proxy, which a start that names one outranks. */
  readonly startProxy?: RouteProxyConfig
  /** The name relay while one runs: its config, while it has one, is what a session that follows the system is set to instead of `systemConfig`'s, and its listener's proxy challenge is answered. A pinned endpoint's challenge is answered whether or not a relay runs. */
  readonly relay?: () => NameRelayLink | undefined
  readonly nameFront?: NameRelayLink['credentials']
  /** Answers the proxy challenge of the bridge's port, and of no other. */
  readonly bridgeFront?: NameRelayLink['credentials']
}
