// What main tells the verifier host of the tunnels: that one has carried a response back. The host's own fetches tell its latch of a tunnel themselves; a request
// that leaves by the tunnel without passing the host (an integration's reader on that route, a page) is seen only at the front main keeps for the tunnel, so main says
// it. The host's latch is answered by this and by nothing a reader answers. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

import { TUNNEL_ROUTES } from './tunnel-routes.js'

/** The tunnels of a profile, and the one the whole browser is on while it is on one: every route there is, so a tunnel added to `TUNNEL_ROUTES` is answered for with no line here. */
export const ANSWERED_ROUTES = [...TUNNEL_ROUTES, 'browser'] as const
export type AnsweredRoute = (typeof ANSWERED_ROUTES)[number]

/** The routes that had carried a response back when the host started, so a host built after the first byte does not wait for one more. */
export interface TunnelAnsweredConfig {
  readonly tunnelsAnswered?: readonly AnsweredRoute[]
}

/** The first byte of an answer came back through the front of `route`, from a target that is not this computer. */
export interface TunnelAnsweredMessage { readonly type: 'tunnel-answered', readonly route: AnsweredRoute }

/** What carries `route` changed: nothing has answered through it as it is now, so the host's latch for it waits for a first answer again, as a host started now would. */
export interface TunnelForgottenMessage { readonly type: 'tunnel-forgotten', readonly route: AnsweredRoute }
