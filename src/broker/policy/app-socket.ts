// Which WebSockets an installed app's page may open, whatever document it opens them from. The served CSP's
// `connect-src` says the same, but only a document that carries it obeys it (one a service worker made carries
// none), so the session itself refuses the rest. Pure; the Electron half is ../../main/sessions/app-socket-gate.ts.

import type { Pattern } from '../../contracts/index.js'
import { connectSrcFor } from './connect-src.js'
import { originFromUrl } from './origin.js'

const DEFAULT_PORTS: Readonly<Record<string, string>> = { 'ws:': '80', 'wss:': '443' }

/**
 * Whether `url`, a WebSocket address, is one `connect-src` admits for a page at `appOrigin` that holds
 * `connectPatterns` as its live `tcp.connect` grant: its own host and port, or a granted `host:port`.
 */
export function appSocketAllowed (url: string, appOrigin: string, connectPatterns: readonly Pattern[]): boolean {
  let socket: URL
  try {
    socket = new URL(url)
  } catch {
    return false
  }
  const port = socket.port === '' ? DEFAULT_PORTS[socket.protocol] : socket.port
  if (port === undefined) return false
  if (originFromUrl(`${socket.protocol === 'wss:' ? 'https' : 'http'}://${socket.host}`) === appOrigin) return true
  return connectSrcFor(connectPatterns).sources.some((source) => source === `${socket.hostname}:${port}` || source === `${socket.hostname}:*`)
}
