// What a session that follows the computer holds back. A host the name router puts on the integration path must reach the name front, never
// a lookup or the computer's proxy or script, and only the script a session was last set to says where its requests go: so a request is
// held unless that very script sends the host to the front. A name the launch maps is the verifier-name guard's (`verifier-name-guard.ts`),
// and a session on a tunnel is carried by its front, which refuses or carries every name itself. Pure over the facts handed in and the
// per-session record of proxy changes (`proxy-answers.ts`).

import type { ProtocolAddresses } from '../../protocols/address.js'
import type { NamePath } from '../../protocols/name-router.js'
import type { Hold } from './pending-namespace-guard.js'
import { lastProxyConfig, proxySetInFlight, proxySetOverran } from './proxy-answers.js'
import { sendsToFront } from './proxy-mirror/name-routing.js'
import type { NameRouting } from './proxy-mirror/name-routing.js'
import type { SystemProxyConfig } from './system-follow.js'

export interface NameFenceDeps {
  /** The path the name router gives `host`. */
  readonly pathOf: (host: string) => NamePath
  /** The address table: what the launch maps, and the namespaces claimed since. */
  readonly table: Pick<ProtocolAddresses, 'namesServedHost' | 'pendingSuffixOf'>
  /** How the controller describes a session: undefined for one that follows the system, else the tunnel it is on (`RouteController.tunnelOf`). */
  readonly tunnelOf: (target: object) => unknown
  /** The routing a config was composed under when it is a script of Orivon's own and that very object; undefined for any other config. */
  readonly routingOf: (config: SystemProxyConfig) => NameRouting | undefined
  /** Whether a config points a session at the bridge, which hands a name on the integration path to the name chain's opener whatever the computer's setting says. */
  readonly isBridge?: (config: SystemProxyConfig) => boolean
  /** Whether the computer's proxy asked the bridge for a sign-in, so that the sessions are on the system's own config: a name held for that is told so. */
  readonly signedIn?: () => boolean
}

/**
 * The hold on a request for `host` in `target`, or undefined when the session carries it or it is none this fence holds.
 * A name under a namespace claimed since launch is held in every session, whatever script it runs: the verifier serves a namespace only
 * from the launch's map, so the front could carry the name no further than a refusal, and the sheet that says to restart is the better
 * answer. A session that follows the computer, or may (its proxy is being set, or a set ran past the wait for it), holds a name on the
 * integration path that the launch does not map unless the script it was last set to sends the name to the name front, or it was last set to
 * the bridge. A session on a tunnel is carried by its front for the rest.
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
    const suffix = deps.table.pendingSuffixOf(host)
    if (suffix !== undefined) return { kind: 'pending', namespace: `.${suffix}` }
    const changing = proxySetInFlight(target) || proxySetOverran(target)
    if (!changing && deps.tunnelOf(target) !== undefined) return undefined
    if (deps.table.namesServedHost(host) || deps.pathOf(host) !== 'integration') return undefined
    const config = changing ? undefined : lastProxyConfig<SystemProxyConfig>(target)
    if (config !== undefined && deps.isBridge?.(config) === true) return undefined
    const routing = config === undefined ? undefined : deps.routingOf(config)
    if (routing !== undefined && sends(routing, host)) return undefined
    return deps.signedIn?.() === true ? { kind: 'sign-in' } : { kind: 'uncarried' }
  }
}
