// What a relay does with a client that takes bytes more slowly than they arrive: it waits for room without leaving listeners behind, and it lets what is queued out before the socket goes.

import type { Duplex } from 'node:stream'

/** The longest a client is given to take what is queued for it: a slow disk or app must not lose the end of a file, and one that takes nothing must not be held. */
export const FLUSH_WAIT_MS = 60_000

/** Resolves once `socket` has taken what was written to it, or has closed. */
export async function drained (socket: Duplex): Promise<void> {
  if (socket.destroyed) return
  await new Promise<void>((resolve) => {
    const done = (): void => {
      socket.off('drain', done)
      socket.off('close', done)
      resolve()
    }
    socket.on('drain', done)
    socket.on('close', done)
  })
}

/** Ends `socket` after what is queued on it, and destroys it once the client has ended too, or after `waitMs` from one that takes nothing or never ends. `destroy` alone would drop the queued bytes. */
export function destroyAfterFlush (socket: Duplex, waitMs: number): void {
  if (socket.destroyed) return
  const timer = setTimeout(() => { socket.destroy() }, waitMs)
  timer.unref()
  socket.once('close', () => { clearTimeout(timer) })
  socket.end()
}
