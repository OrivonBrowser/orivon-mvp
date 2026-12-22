// Whether the server at an address says it is the name that was looked up. A
// DNS filter answers a name with its own server, whose certificate is for
// another name; node-dns.ts asks this of the system resolver's answers only.
// The chain and the dates are not judged here: the node's own TLS does that.

import { checkServerIdentity, connect } from 'node:tls'
import type { ConnectionOptions } from 'node:tls'

export const CERTIFICATE_PORT = 443
export const CERTIFICATE_TIMEOUT_MS = 4_000

/** Undefined when no TLS handshake could be had: many names serve none on this port. */
export async function certifiesName (address: string, hostname: string, options: ConnectionOptions & { readonly port?: number } = {}): Promise<boolean | undefined> {
  return await new Promise((resolve) => {
    const socket = connect({ host: address, port: CERTIFICATE_PORT, ...options, servername: hostname, rejectUnauthorized: false })
    const end = (verdict: boolean | undefined): void => {
      clearTimeout(timer)
      socket.destroy()
      resolve(verdict)
    }
    const timer = setTimeout(() => { end(undefined) }, CERTIFICATE_TIMEOUT_MS)
    socket.once('secureConnect', () => {
      const certificate = socket.getPeerCertificate()
      end(Object.keys(certificate).length === 0 ? undefined : checkServerIdentity(hostname, certificate) === undefined)
    })
    socket.once('error', () => { end(undefined) })
  })
}
