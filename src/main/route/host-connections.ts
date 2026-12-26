// The connections an opener handed out for a host on the integration path, kept so that a host answered another way does not go on being served by the old answer's connections. The partition stamp reads a
// host's decision for every request, so a connection kept open under `address` carries the verifier's marks to that address's server once the host is `content`, and one kept open under `content` loses them when
// it is `address`. Chromium keeps connections for as long as it likes and Electron cannot close one host's, so the opener ends them itself: a connection handed out under another kind of answer ends when
// the next is handed out, and the one that triggered it is untouched (the opener refuses that one itself where
// requests waiting on it were stamped for the verifier). Electron-free.

import type { Socket } from 'node:net'
import type { NameDecision } from '../../protocols/name-router.js'
import type { TunnelKind } from './route-state.js'

export interface HostConnections {
  /** Notes `socket`, which was just opened for `host` on `route` under `kind`, and ends every connection still open for that host on that route that was opened under another kind. A socket already destroyed is not noted, though the answer it carries still ends the others. */
  readonly opened: (host: string, route: TunnelKind | undefined, kind: NameDecision, socket: Socket) => void
}

interface Held {
  readonly socket: Socket
  readonly kind: NameDecision
}

/** A host holds no line break, so a route and a host never run together. */
const keyOf = (host: string, route: TunnelKind | undefined): string => `${route ?? ''}\n${host}`

export function createHostConnections (): HostConnections {
  const open = new Map<string, Set<Held>>()
  return {
    opened: (host, route, kind, socket) => {
      const key = keyOf(host, route)
      const held = open.get(key) ?? new Set<Held>()
      for (const other of [...held]) {
        if (other.kind === kind) continue
        held.delete(other)
        // The front closes the client's side when its upstream fails; a socket nobody listens to would throw the error.
        other.socket.on('error', () => {})
        other.socket.destroy(new Error('the host was answered another way'))
      }
      // The answer still replaces the old one, so the others ended above. A socket that is gone has no 'close' left to say so: kept, it would stay until another kind of answer ended it for nothing.
      if (socket.destroyed) {
        if (held.size === 0) open.delete(key)
        else open.set(key, held)
        return
      }
      const mine: Held = { socket, kind }
      held.add(mine)
      open.set(key, held)
      socket.once('close', () => {
        held.delete(mine)
        if (held.size === 0 && open.get(key) === held) open.delete(key)
      })
    }
  }
}
