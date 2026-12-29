// A real `PortPair` (./port-transport.ts), backed by an actual `MessageChannelMain`. The one place the transport makes
// one: everything else takes a pair, so a test gives it a plain object.

import { MessageChannelMain } from 'electron'
import type { MessagePortMain } from 'electron'
import type { PortLike, PortPair } from './port-transport.js'

export function realPortPair (): PortPair {
  const { port1, port2 } = new MessageChannelMain()
  const wrapped: PortLike = {
    // `transfer` is `readonly unknown[]` at this structural boundary
    // (./port-transport.ts's own PortPair.port2, `unknown` for the same
    // reason) but is ALWAYS, in production, an array of this module's own
    // freshly-minted MessagePortMain values -- the only thing anything in
    // the transport ever puts in one (./server.ts's AcceptedMessage.port,
    // the sole BrokerToRendererMessage member that carries a transferable
    // -- contracts/ipc.ts's own header rule 1). Cast at this one real-
    // Electron call site rather than widening MessagePortMain's own
    // `.postMessage` signature.
    // PASSING `undefined` AS THE TRANSFER LIST IS NOT THE SAME AS OMITTING
    // IT. Electron's MessagePortMain binding validates the argument when it
    // is present at all, so `postMessage(message, undefined)` throws
    // "transferables must be an array of MessagePorts" -- and that is every
    // ordinary data message, not just an accept. A plain object PortLike
    // accepts `undefined` happily, so unit tests cannot see this; the real
    // e2e caught it as every socket byte pump failing at once.
    postMessage: (message, transfer) => {
      if (transfer === undefined) port1.postMessage(message)
      else port1.postMessage(message, transfer as MessagePortMain[])
    },
    // Started only once something listens: a started port with no listener drops what arrives, a stopped one holds it.
    onMessage: (listener) => {
      port1.on('message', (event) => { listener(event.data) })
      port1.start()
    },
    onClose: (listener) => { port1.on('close', listener) },
    close: () => { port1.close() }
  }
  return { port1: wrapped, port2 }
}
