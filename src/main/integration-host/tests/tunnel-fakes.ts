// What the specs of the tunnel bridge share: a pair of ports joined in memory, whose host end is the document's real state machine
// for one socket's port (src/preload/ports/socket.ts), and a host that answers the bridge's messages the way the preload does.
import type { PortLike as HostPortLike } from '../../../preload/ports/socket.js'
import { createSocketPort } from '../../../preload/ports/socket.js'
import type { SocketPort } from '../../../preload/ports/socket.js'
import type { PortLike, PortPair } from '../../../broker/transport/relay/port-transport.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'

export interface MemoryPorts {
  readonly pair: PortPair
  /** The document's end of the port. */
  readonly host: HostPortLike
  /** Every message the main end posted, in order. */
  readonly posted: unknown[]
  /** True once the main end closed its port. */
  closedByMain: () => boolean
  /** The document closes its end, as a page that navigated away does. */
  closeFromHost: () => void
  /** The document posts what a hostile page could post, with no state machine of its own in the way. */
  postFromHost: (message: unknown) => void
}

/** Two ports joined in memory: a message is delivered on a later turn, as a real port delivers it. */
export function memoryPorts (): MemoryPorts {
  let mainListener: ((message: unknown) => void) | undefined
  let mainCloseListener: (() => void) | undefined
  let hostListener: ((message: unknown) => void) | undefined
  let mainClosed = false
  let hostClosed = false
  const posted: unknown[] = []
  const main: PortLike = {
    // A message posted before the close is delivered, as a real port delivers it.
    postMessage: (message) => {
      if (mainClosed) return
      posted.push(message)
      queueMicrotask(() => { hostListener?.(message) })
    },
    onMessage: (listener) => { mainListener = listener },
    onClose: (listener) => { mainCloseListener = listener },
    close: () => { mainClosed = true }
  }
  const host: HostPortLike = {
    postMessage: (message) => { queueMicrotask(() => { if (!hostClosed && !mainClosed) mainListener?.(message) }) },
    onMessage: (listener) => { hostListener = listener },
    close: () => { hostClosed = true; queueMicrotask(() => { mainCloseListener?.() }) }
  }
  return {
    pair: { port1: main, port2: host },
    host,
    posted,
    closedByMain: () => mainClosed,
    closeFromHost: () => { host.close() },
    postFromHost: (message) => { queueMicrotask(() => { mainListener?.(message) }) }
  }
}

/** The document's end of one stream: the preload's socket port over the host end of the pair. */
export function hostEnd (ports: MemoryPorts, id: number): SocketPort {
  return createSocketPort({ handleId: String(id), port: ports.host })
}

export interface TunnelRig {
  /** Every message the bridge sent on the channel. */
  readonly sent: ToIntegration[]
  /** The ports of the streams, by the id they were delivered under. */
  readonly delivered: Map<number, MemoryPorts>
  readonly pairs: MemoryPorts[]
}

/** The deps of a bridge whose channel and port delivery are recorded here. */
export function tunnelRig (options: { readonly frame?: boolean } = {}): TunnelRig & { readonly deps: { readonly send: (message: ToIntegration) => boolean, readonly deliver: (id: number, port: unknown) => boolean, readonly createPortPair: () => PortPair } } {
  const sent: ToIntegration[] = []
  const delivered = new Map<number, MemoryPorts>()
  const pairs: MemoryPorts[] = []
  return {
    sent,
    delivered,
    pairs,
    deps: {
      send: (message) => { sent.push(message); return true },
      deliver: (id, port) => {
        if (options.frame === false) return false
        const made = pairs.find((candidate) => candidate.host === port)
        if (made === undefined) return false
        delivered.set(id, made)
        return true
      },
      createPortPair: () => {
        const made = memoryPorts()
        pairs.push(made)
        return made.pair
      }
    }
  }
}

/** Waits for turns of the event loop that messages posted between memory ports need. */
export async function settle (turns = 6): Promise<void> {
  for (let turn = 0; turn < turns; turn++) await Promise.resolve()
}
