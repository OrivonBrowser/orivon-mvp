// Which routes' latches the first byte back through a tunnel answers, and which a change under a tunnel makes forget (`tunnel-answered.ts`): the tunnel's own, the whole browser's while the
// whole browser is on that tunnel, and the third-party tunnel's while a built-in one stands in for it. Electron-free.

import type { AnsweredRoute } from '../../protocols/verifier-host/protocol.js'
import type { TunnelKind } from './route-state.js'
import { forgetTunnelAnswered } from './tunnel-answered.js'

/** What the hub tells of its routing, read at each use. */
export interface AnsweredView {
  readonly everywhere: () => boolean
  /** The tunnel the whole browser is on while it is on one: the default tunnel as it is carried now. */
  readonly browserKind: () => TunnelKind | undefined
  /** Whether a built-in tunnel is `kind` and carries the third-party tunnel's connections, because no tunnel integration is active. */
  readonly standsIn: (kind: TunnelKind) => boolean
}

export interface AnsweredRoutes {
  /** The routes a byte back through the tunnel `kind` answers: its own, and the whole browser's while the whole browser is on that tunnel. */
  readonly answeredBy: (kind: TunnelKind) => readonly AnsweredRoute[]
  /** The routes a change under the tunnel `kind` (what carries it moved) makes forgotten: those it answers, and the third-party tunnel's while `kind` stands in for it. */
  readonly carriedBy: (kind: TunnelKind) => readonly AnsweredRoute[]
  /** Forgets that `routes` ever carried a response back: what carries them changed, so the next first byte answers them anew. */
  readonly forget: (routes: readonly AnsweredRoute[]) => void
}

export function answeredRoutes (view: AnsweredView): AnsweredRoutes {
  const answeredBy = (kind: TunnelKind): readonly AnsweredRoute[] => view.everywhere() && kind === view.browserKind() ? [kind, 'browser'] : [kind]
  return {
    answeredBy,
    carriedBy: (kind) => view.standsIn(kind) ? [...answeredBy(kind), 'integration'] : answeredBy(kind),
    forget: (routes) => { for (const route of new Set(routes)) forgetTunnelAnswered(route) }
  }
}
