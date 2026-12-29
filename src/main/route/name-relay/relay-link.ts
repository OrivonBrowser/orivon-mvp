// What the route controller takes of the name relay, and nothing else: the config that sessions following the system are
// set to while the relay is active, and the credentials its own listener's proxy challenge is answered with. Types only.

import type { RouteChallengeSource } from '../lookup-session.js'
import type { SystemProxyConfig } from '../system-follow.js'

export interface NameRelayLink {
  /** What a session that follows the system is set to while the relay is active; undefined while it is not, and the mirror's config applies. */
  readonly config: () => SystemProxyConfig | undefined
  /** What a proxy challenge from the relay's listener is answered with; undefined for a challenge from anything else. */
  readonly credentials: RouteChallengeSource
  /** The port of the listener a session is pointed at while one is up, which carries a host on the integration path through the integration opener as the name front does; undefined while there is none. */
  readonly port: () => number | undefined
  /** Whether a session last set to `config` is pointed at one of the relay's listeners, which carries every host it is sent. */
  readonly carries: (config: SystemProxyConfig) => boolean
}
