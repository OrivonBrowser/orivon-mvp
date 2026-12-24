// The datagram socket of an integration while the system may send connections through a proxy, which carries no datagrams. The one kind that is answered is a DNS question to a public address, port 53:
// it is asked over DNS-over-HTTPS instead, in the same bytes (RFC 8484), and the answer is handed back as a datagram from the resolver that was asked. No socket is bound, so nothing leaves this
// computer in a datagram and nothing on it can write to this one. Which addresses a question may name is the grant's, checked before `send` (../capabilities/net-udp.ts).

import type { Datagram } from '../../contracts/index.js'
import type { BoundUdpSocket } from '../udp-contracts.js'
import type { PortRange } from '../policy/bind.js'
import { dnsQuestions } from '../route/dns-questions.js'
import type { NamesOverHttps } from './way.js'

/** Answers the holder has not read yet, per socket. */
const INBOUND_QUEUE = 64

/** How many of these sockets were made, so that each says it holds another port. */
let made = 0

/** A port of the ranges the holder may bind, told in place of a real one: no socket holds it. */
function portToTell ([first]: readonly PortRange[]): number {
  if (first === undefined) return 0
  return first.lo + made % (first.hi - first.lo + 1)
}

/** A datagram socket that answers DNS questions through `ask` and sends nothing. `ranges`: the ports its holder may bind, or the one it named. */
export function dnsOnlySocket (ask: NamesOverHttps['ask'], ranges: readonly PortRange[]): BoundUdpSocket {
  const ended = new AbortController()
  let controller: ReadableStreamDefaultController<Datagram> | undefined
  let dropped = 0
  const readable = new ReadableStream<Datagram>({ start (c) { controller = c } }, { highWaterMark: INBOUND_QUEUE })
  const send = dnsQuestions<Datagram>(async (_datagram, question, signal) => await ask(question, signal), ended.signal, (datagram, data) => {
    if ((controller?.desiredSize ?? 0) <= 0) { dropped += 1; return }
    controller?.enqueue({ ...datagram, data })
  })
  made += 1
  return {
    readable,
    send: async (datagram) => send(datagram),
    localAddress: '127.0.0.1',
    localPort: portToTell(ranges),
    get droppedInbound () { return dropped },
    destroy: async () => {
      if (ended.signal.aborted) return
      ended.abort()
      try { controller?.close() } catch { /* already closed */ }
    }
  }
}
