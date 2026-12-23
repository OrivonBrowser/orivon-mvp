// The system's own queue in front of a UDP socket, asked for by the broker's sockets that carry an app's datagrams.

import type { Socket } from 'node:dgram'

/**
 * What a system gives a socket that asks for nothing (64 KiB on Windows, about 200 KiB on Linux) holds some tens of
 * datagrams, so one TCP window of a tunnel, or one stall of this process, overflows it and the rest are lost. This would hold
 * a few such windows; many Linux systems allow about a tenth of it (`net.core.rmem_max`). It is a ceiling, not memory taken: a
 * system uses it only for datagrams that wait.
 */
export const UDP_RECEIVE_BUFFER_BYTES = 4 * 1024 * 1024

/**
 * Asks for the buffer on a BOUND socket: before the bind there is nothing to set it on. Linux and Windows cut the size to
 * their own limit; macOS refuses one over it, and the socket then keeps the buffer it had.
 */
export function askReceiveBuffer (socket: Socket): void {
  try {
    socket.setRecvBufferSize(UDP_RECEIVE_BUFFER_BYTES)
  } catch {
    // A smaller buffer loses more of a burst and breaks nothing else.
  }
}
