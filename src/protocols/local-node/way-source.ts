// How the node's process learns which way the system sends a connection: it asks main over the parent port, once for each
// connection, and nothing is kept, since a script or an exception may answer one address and not the next. An answer that
// does not come is a refusal, so a connection nobody spoke for is never made.

import type { ParentChannel } from './route-source.js'
import type { SystemWay } from './protocol.js'

/** Which way the system sends a connection to `host` (an address, or a name the proxy is to look up) and `port`. */
export type AskWay = (host: string, port: number) => Promise<SystemWay>

export interface WaySource {
  readonly ask: AskWay
  /** Called when main says the system's proxy moved: what was opened under the old answer must end. */
  readonly onReset: (listener: () => void) => void
}

/** A proxy script may be slow, and the system may still be looking for one. */
export const WAY_TIMEOUT_MS = 15_000

export function createParentWaySource (channel: ParentChannel, timeoutMs = WAY_TIMEOUT_MS): WaySource {
  let nextId = 0
  const waiting = new Map<number, (way: SystemWay) => void>()
  const resets: Array<() => void> = []

  channel.listen((message) => {
    if (message.type === 'route-reset') { for (const listener of resets) listener(); return }
    if (message.type !== 'way') return
    const answer = waiting.get(message.id)
    waiting.delete(message.id)
    answer?.(message.way)
  })

  return {
    ask: async (host, port) => await new Promise<SystemWay>((resolve, reject) => {
      nextId += 1
      const id = nextId
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error('main did not say which way the system sends the connection')) }, timeoutMs)
      timer.unref()
      waiting.set(id, (way) => { clearTimeout(timer); resolve(way) })
      channel.post({ type: 'way-ask', id, host, port })
    }),
    onReset: (listener) => { resets.push(listener) }
  }
}
