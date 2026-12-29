// DNS over HTTPS (RFC 8484) through an app's route: the route opens the connection to the server's name, so no name
// is looked up on this computer, and the TLS handshake and certificate check run here against that name.

import { request } from 'node:https'
import type { Socket } from 'node:net'
import { MAX_MESSAGE_BYTES } from '../dns/message.js'
import type { Route } from '../route/provider.js'
import { secureOver } from '../route/secured-stream.js'
import { DnsTransportError } from './dns-classic.js'

/** How long the server has to answer once the route's connection is open. */
export const ROUTED_DOH_TIMEOUT_MS = 10_000
export const DNS_MESSAGE_TYPE = 'application/dns-message'

export async function postThroughRoute (route: Route, url: string, query: Uint8Array, signal: AbortSignal, ca?: string): Promise<Uint8Array> {
  const target = new URL(url)
  const host = target.hostname
  const port = target.port === '' ? 443 : Number(target.port)
  const carrier: Socket = await route.provider.connect(host, port, signal)
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(ROUTED_DOH_TIMEOUT_MS)])
  const said = (error: unknown): unknown => deadline.aborted && !signal.aborted ? new DnsTransportError('ETIMEOUT') : error
  const secured = await secureOver(carrier, { servername: host, ...(ca === undefined ? {} : { ca }) }, { signal: deadline }).catch((error: unknown) => { throw said(error) })
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const sent = request({
        method: 'POST', host, port, path: target.pathname, signal: deadline, createConnection: () => secured,
        headers: { host: target.host, accept: DNS_MESSAGE_TYPE, 'content-type': DNS_MESSAGE_TYPE, 'content-length': query.length }
      }, (response) => {
        if (response.statusCode !== 200 || response.headers['content-type']?.startsWith(DNS_MESSAGE_TYPE) !== true) {
          reject(new DnsTransportError('EBADRESP'))
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_MESSAGE_BYTES) reject(new DnsTransportError('EBADRESP'))
          else chunks.push(chunk)
        })
        response.on('end', () => { resolve(Uint8Array.from(Buffer.concat(chunks))) })
        response.on('error', reject)
      })
      sent.on('error', (error) => { reject(said(error)) })
      sent.end(query)
    })
  } finally {
    secured.destroy()
    carrier.destroy()
  }
}
