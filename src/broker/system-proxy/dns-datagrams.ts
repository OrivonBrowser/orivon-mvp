// A datagram socket for a node behind a proxy, which carries no datagrams. The one thing a node may send in one is a DNS
// question (node-net.ts allows port 53 alone), so each is asked as DNS-over-HTTPS instead, in the same bytes (RFC 8484),
// and the answer is handed back as a datagram from the resolver the node asked. No socket is bound.

import type { Datagram } from '../../contracts/index.js'
import type { Bind, BoundUdpSocket } from '../../broker/broker-contracts.js'
import { allowlisted } from '../gateways/allowlisted-fetch.js'
import type { WebFetch } from '../gateways/allowlisted-fetch.js'
import { readCapped } from '../gateways/gateways.js'
import { DNS_PORT } from './node-net.js'

/** Questions of one socket being asked at once; the rest are dropped, as a datagram may be. */
export const MAX_QUESTIONS = 32
/** The longest question passed on: a DNS question is a name and a few options. */
const MAX_QUESTION_BYTES = 1_232
const MAX_ANSWER_BYTES = 64 * 1024
const MESSAGE = 'application/dns-message'
/** Answers the node has not read yet, per socket. */
const INBOUND_QUEUE = 64

let fakePort = 49_152

export function dnsOverHttpsBind (endpoints: readonly string[], fetch: WebFetch, timeoutMs: number): Bind {
  const send = allowlisted(endpoints, fetch, 'a local node')

  async function ask (question: Uint8Array, ended: AbortSignal): Promise<Uint8Array | undefined> {
    for (const endpoint of endpoints) {
      try {
        // The JSON form has an address of its own at some providers; the wire form is at this path at all of them.
        const response = await send(new URL('/dns-query', endpoint).toString(), { method: 'POST', headers: { accept: MESSAGE, 'content-type': MESSAGE }, body: new Uint8Array(question), signal: AbortSignal.any([ended, AbortSignal.timeout(timeoutMs)]) })
        if (!response.ok) { await response.body?.cancel(); continue }
        const answer = await readCapped(response, MAX_ANSWER_BYTES)
        if (answer.byteLength >= 12) return answer
      } catch {
        if (ended.aborted) return undefined
      }
    }
    return undefined
  }

  return async () => {
    const ended = new AbortController()
    let controller: ReadableStreamDefaultController<Datagram> | undefined
    let asking = 0
    let dropped = 0
    const readable = new ReadableStream<Datagram>({ start (c) { controller = c } }, { highWaterMark: INBOUND_QUEUE })
    const deliver = (datagram: Datagram, answer: Uint8Array): void => {
      if (ended.signal.aborted) return
      if ((controller?.desiredSize ?? 0) <= 0) { dropped += 1; return }
      // The transaction id is the question's, whatever a provider made of it.
      const data = new Uint8Array(answer)
      data.set(datagram.data.subarray(0, 2))
      controller?.enqueue({ ...datagram, data })
    }
    fakePort = fakePort >= 65_000 ? 49_152 : fakePort + 1
    const bound: BoundUdpSocket = {
      readable,
      send: async (datagram) => {
        if (datagram.port !== DNS_PORT) return { sent: false, code: 'denied' }
        if (datagram.data.byteLength < 12 || datagram.data.byteLength > MAX_QUESTION_BYTES) return { sent: false, code: 'invalid' }
        if (asking >= MAX_QUESTIONS) return { sent: false, code: 'limit' }
        asking += 1
        ask(datagram.data, ended.signal).then((answer) => { if (answer !== undefined) deliver(datagram, answer) }).catch(() => {}).finally(() => { asking -= 1 })
        return { sent: true }
      },
      localAddress: '127.0.0.1',
      localPort: fakePort,
      get droppedInbound () { return dropped },
      destroy: async () => {
        if (ended.signal.aborted) return
        ended.abort()
        try { controller?.close() } catch { /* already closed */ }
      }
    }
    return bound
  }
}
