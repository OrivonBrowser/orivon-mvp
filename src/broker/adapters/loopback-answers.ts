// Whether something on this computer already serves a port, asked by connecting to it. It opens no listener, so
// nothing on the network can reach it (ADR-0139).

import { connect } from 'node:net'

/** A listener on loopback completes the handshake at once; Windows takes about two seconds to report that there is none. */
const ANSWER_WAIT_MS = 250

export function loopbackAnswers (address: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: address, port })
    const done = (answered: boolean): void => {
      clearTimeout(timer)
      socket.destroy()
      resolve(answered)
    }
    const timer = setTimeout(() => { done(false) }, ANSWER_WAIT_MS)
    // A connect from the very port it asks about reaches itself, and nothing is there.
    socket.once('connect', () => { done(socket.localPort !== port) })
    socket.once('error', () => { done(false) })
  })
}
