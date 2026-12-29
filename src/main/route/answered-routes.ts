// Which routes' latches the first byte back through a tunnel answers, and which a change under a tunnel makes forget (`tunnel-answered.ts`): the tunnel's own, and the whole
// browser's while the whole browser is on that tunnel. Electron-free.

import type { AnsweredRoute } from '../../protocols/verifier-host/protocol.js'
import type { TunnelKind } from './route-state.js'
import { forgetTunnelAnswered } from './tunnel-answered.js'

/** What the hub tells of its routing, read at each use. */
export interface AnsweredView {
  readonly everywhere: () => boolean
  /** The tunnel the whole browser is on while it is on one: the default tunnel. */
  readonly browserKind: () => TunnelKind | undefined
}

export interface AnsweredRoutes {
  /** The routes a byte back through the tunnel `kind` answers, and that a change under it makes forgotten: its own, and the whole browser's while the whole browser is on that tunnel. */
  readonly answeredBy: (kind: TunnelKind) => readonly AnsweredRoute[]
  /** Forgets that `routes` ever carried a response back: what carries them changed, so the next first byte answers them anew. */
  readonly forget: (routes: readonly AnsweredRoute[]) => void
}

export function answeredRoutes (view: AnsweredView): AnsweredRoutes {
  const answeredBy = (kind: TunnelKind): readonly AnsweredRoute[] => view.everywhere() && kind === view.browserKind() ? [kind, 'browser'] : [kind]
  return {
    answeredBy,
    forget: (routes) => { for (const route of new Set(routes)) forgetTunnelAnswered(route) }
  }
}
