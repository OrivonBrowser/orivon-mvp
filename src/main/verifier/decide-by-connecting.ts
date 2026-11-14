// Has a front decide a name by asking it for a connection to the name and leaving it at once: what the decision gate (`decision-gate.ts`) needs when a session
// stamps a request before Chromium has connected. The front decides and records exactly as it does for a connection a session makes. Needs `node:net` only.

import { connect } from 'node:net'

/**
 * Sends the front at `port` a `CONNECT` for `host`, signed in with `credentials`, waits for its first answer (or `waitMs`), and closes the connection.
 * The answer's words are not read: what matters is the decision the front recorded on the way.
 */
export async function decideByConnecting (port: number, credentials: { readonly username: string, readonly password: string }, host: string, waitMs: number): Promise<void> {
  const socket = connect(port, '127.0.0.1')
  try {
    const opened = await new Promise<boolean>((resolve) => { socket.once('connect', () => { resolve(true) }); socket.once('error', () => { resolve(false) }) })
    if (!opened) return
    const proof = Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')
    socket.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\nProxy-Authorization: Basic ${proof}\r\n\r\n`)
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, waitMs)
      const done = (): void => { clearTimeout(timer); resolve() }
      socket.once('data', done)
      socket.once('close', done)
      socket.once('error', done)
    })
  } finally {
    socket.destroy()
  }
}
