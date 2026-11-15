// What a session that follows the computer holds back. A host the name router puts on the integration path must reach the name front, never
// a lookup or the computer's proxy or script, and only the script a session was last set to says where its requests go: so a request is
// held unless that very script sends the host to the front. A session on a tunnel is carried by its front, which refuses or carries every
// name itself. Pure over the facts handed in and the per-session record of proxy changes (`proxy-answers.ts`).

import type { NamePath } from '../../protocols/name-router.js'
import type { Hold } from './name-hold-guard.js'
import { lastProxyConfig, proxySetInFlight, proxySetOverran } from './proxy-answers.js'
import { sendsToFront } from './proxy-mirror/name-routing.js'
import type { NameRouting } from './proxy-mirror/name-routing.js'
import type { SystemProxyConfig } from './system-follow.js'

export interface NameFenceDeps {
  /** The path the name router gives `host`. */
  readonly pathOf: (host: string) => NamePath
  /** How the controller describes a session: undefined for one that follows the system, else the tunnel it is on (`RouteController.tunnelOf`). */
  readonly tunnelOf: (target: object) => unknown
  /** Whether `host` is a developer name, which the launch rules map to loopback and the session's script answers `DIRECT`: the verifier-name guard carries it, so no hold is placed on it here. */
  readonly developerHost?: (host: string) => boolean
  /** The routing a config was composed under when it is a script of Orivon's own and that very object; undefined for any other config. */
  readonly routingOf: (config: SystemProxyConfig) => NameRouting | undefined
  /** Whether a config points a session at the name relay's listener, which opens a host on the integration path through the integration opener as the name front does. */
  readonly isRelay?: (config: SystemProxyConfig) => boolean
  /** Whether a config points a session at the bridge, which hands a name on the integration path to the name chain's opener whatever the computer's setting says. */
  readonly isBridge?: (config: SystemProxyConfig) => boolean
  /** Whether the computer's proxy asked the bridge for a sign-in, so that the sessions are on the system's own config: a name held for that is told so. */
  readonly signedIn?: () => boolean
}

/**
 * The hold on a request for `host` in `target`, or undefined when the session carries it or it is none this fence holds.
 * A session that follows the computer, or may (its proxy is being set, or a set ran past the wait for it), holds a name on the
 * integration path, a developer name aside, unless the script it was last set to sends the name to the name front, or it was last set to
 * the bridge or the name relay. A session on a tunnel is carried by its front for the rest.
 */
export function createNameFence (deps: NameFenceDeps): (target: object, host: string) => Hold | undefined {
  const askedOf = new WeakMap<NameRouting, (host: string) => boolean>()
  const sends = (routing: NameRouting, host: string): boolean => {
    let ask = askedOf.get(routing)
    if (ask === undefined) {
      ask = sendsToFront(routing)
      askedOf.set(routing, ask)
    }
    return ask(host)
  }
  return (target, host) => {
    const changing = proxySetInFlight(target) || proxySetOverran(target)
    if (!changing && deps.tunnelOf(target) !== undefined) return undefined
    if (deps.pathOf(host) !== 'integration' || deps.developerHost?.(host) === true) return undefined
    const config = changing ? undefined : lastProxyConfig<SystemProxyConfig>(target)
    if (config !== undefined && (deps.isBridge?.(config) === true || deps.isRelay?.(config) === true)) return undefined
    const routing = config === undefined ? undefined : deps.routingOf(config)
    if (routing !== undefined && sends(routing, host)) return undefined
    return deps.signedIn?.() === true ? { kind: 'sign-in' } : { kind: 'uncarried' }
  }
}
