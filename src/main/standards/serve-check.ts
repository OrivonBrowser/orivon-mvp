// Whom a hosted integration may answer: the site or app a call serves is looked at as well as the integration that asks.

import { fail } from '../../broker/errors.js'
import type { TunnelKind } from '../route/route-state.js'
import { originOf } from './builtin-providers/environment.js'
import type { BuiltinEnvironment } from './builtin-providers/environment.js'
import type { ServedParties } from './standard-router.js'

export interface ServeCheckDeps extends Pick<BuiltinEnvironment, 'routedApp'> {
  /** The tunnel the website at `origin` has of its own, if it has one. */
  readonly siteTunnel: (origin: string) => TunnelKind | undefined
  /** Whether the integration may serve a website on `tunnel`: its own requests leave by that tunnel (`hosted-providers.ts`). */
  readonly mayServeTunnelSite: (tunnel: TunnelKind) => boolean
}

const refuse = (): never => { throw fail('unavailable', 'no provider can answer this call now') }

/**
 * Throws `unavailable` when a party of the call cannot be answered from here: an app the person routed through a tunnel, since the
 * integration would leave by its own route and not the app's, or a website on a tunnel of its own while the integration is not on that
 * tunnel. A party with no origin, such as the browser's own payments, is not looked at. A chain that serves the load of a website in a tunnel's
 * profile (`parties.tunnel`) is held to that tunnel as a call the website itself made is.
 */
export function checkServed (deps: ServeCheckDeps, parties: ServedParties): void {
  const check = (origin: string | undefined): void => {
    if (origin === undefined) return
    if (deps.routedApp(origin)) refuse()
    const tunnel = deps.siteTunnel(origin)
    if (tunnel !== undefined && !deps.mayServeTunnelSite(tunnel)) refuse()
  }
  if (parties.tunnel !== undefined && !deps.mayServeTunnelSite(parties.tunnel)) refuse()
  check(originOf(parties.caller))
  if (parties.onBehalfOf !== undefined) check(originOf(parties.onBehalfOf))
}
