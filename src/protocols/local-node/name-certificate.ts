// Whether the server at an address has a certificate the name's owner could
// have. A DNS filter answers a name with its own server, whose certificate is
// for another name or signed by nobody trusted; node-dns.ts asks this of the
// system resolver's answers only. The certificate is verified as usual: a server
// refused here is one the node's own TLS would refuse too. Dates are not held
// against it, so that a wrong clock drops no answer.

import { connect } from 'node:tls'
import type { ConnectionOptions } from 'node:tls'

export const CERTIFICATE_PORT = 443
export const CERTIFICATE_TIMEOUT_MS = 4_000

const REFUSED: ReadonlySet<string> = new Set(['ERR_TLS_CERT_ALTNAME_INVALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'])

/** Undefined when it cannot be told: many names serve no TLS on this port. */
export async function certifiesName (address: string, hostname: string, options: ConnectionOptions & { readonly port?: number } = {}): Promise<boolean | undefined> {
  return await new Promise((resolve) => {
    const socket = connect({ host: address, port: CERTIFICATE_PORT, ...options, servername: hostname })
    const end = (verdict: boolean | undefined): void => {
      clearTimeout(timer)
      socket.destroy()
      resolve(verdict)
    }
    const timer = setTimeout(() => { end(undefined) }, CERTIFICATE_TIMEOUT_MS)
    socket.once('secureConnect', () => { end(true) })
    socket.once('error', (error: NodeJS.ErrnoException) => { end(REFUSED.has(error.code ?? '') ? false : undefined) })
  })
}
