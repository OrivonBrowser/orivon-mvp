// A session that is no website's own but works for a page in a tunnel's profile: the pages a website shows inside its own
// (`../embed/`) and its child processes (`../children/`). It is pointed at the front of that profile once and for good, so it
// leaves as the page does and nothing has to move it when a tab changes.

import type { RouteController, RouteSession } from './route-controller.js'
import { profileOrigin } from './route-hub.js'
import type { TunnelKind } from './route-state.js'
import { routedBypassRules } from './verifier-name-guard.js'

/**
 * Resolves once `session` leaves through the profile of `kind`, as the profile's own session does: its front, its policy on
 * every web contents (unless `webrtc` is false, for one that confines its own), the names the verifier answers for left on this
 * machine. Rejects when it could not be pointed: the session then reaches nothing, not even what no request handler sees (a
 * connection a page opens ahead of a request, WebRTC over TCP), until a later call points it.
 */
export async function joinProfile (controller: Pick<RouteController, 'prepare' | 'confineSite'>, kind: TunnelKind, session: RouteSession, webrtc = true): Promise<void> {
  try {
    await controller.prepare(profileOrigin(kind), session, { webrtc, bypass: routedBypassRules().join(';') })
  } catch (error) {
    await controller.confineSite(session)
    throw error
  }
}
