// Which tunnels have carried a response back, and who is told the first time one has. The front of a tunnel's profile (`front.ts`) is where the bytes of every request
// that leaves by that tunnel pass, whoever sent it: a page, an integration's reader on that route, the verifier host. The first byte of an answer from a target that is not
// this computer, back through the front, is the one fact that says the tunnel is open; a reader's own answer says nothing of it, since it may come from its own store. It holds only until what carries
// the route changes: a route is then forgotten, and the first byte back through the tunnel as it is now answers it anew.
// Electron-free.

import type { AnsweredRoute } from '../../protocols/verifier-host/protocol.js'

const answered = new Set<AnsweredRoute>()
const listeners = new Set<(route: AnsweredRoute) => void>()
const forgetting = new Set<(route: AnsweredRoute) => void>()

/** Called by the hub when the front of `route` carried the first byte of an answer back. Tells the listeners the first time for each route, and no later one. */
export function noteTunnelAnswered (route: AnsweredRoute): void {
  if (answered.has(route)) return
  answered.add(route)
  for (const listener of [...listeners]) listener(route)
}

/**
 * Called by the hub when what carries `route` changed (the proxy's address, the tunnel integration, the tunnel the whole browser is on): what answered was the tunnel as it was. The route is
 * forgotten, so the next first byte back tells the listeners again, and the listeners of forgetting are told even when main had no answer to forget, since a host's own requests answer its latch too.
 */
export function forgetTunnelAnswered (route: AnsweredRoute): void {
  answered.delete(route)
  for (const listener of [...forgetting]) listener(route)
}

/** The routes that have carried a response back so far: what a host that starts is told, so a host built after the first byte does not wait for one more. */
export const tunnelsAnswered = (): readonly AnsweredRoute[] => [...answered]

/** Calls `listener` the first time each route answers, from now on. Returns how to stop. */
export function onTunnelAnswered (listener: (route: AnsweredRoute) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Calls `listener` each time a route is forgotten (`forgetTunnelAnswered`), from now on. Returns how to stop. */
export function onTunnelForgotten (listener: (route: AnsweredRoute) => void): () => void {
  forgetting.add(listener)
  return () => { forgetting.delete(listener) }
}

/** Forgets what answered, for a test. */
export function resetTunnelsAnswered (): void {
  answered.clear()
}
