// The one kind of datagram that is still carried where datagrams are not: a DNS question to a public address, port 53, which can be asked some other way and answered as a datagram from the address
// that was asked. `dnsQuestions` holds what a question may be and how many are asked at once, for every such way; `askOverStream` is the way of a route that carries streams alone, DNS over TCP
// (RFC 7766). The other, DNS over HTTPS behind the system's proxy, is ../system-proxy/dns-datagrams.ts.

import type { Socket } from 'node:net'
import { LIMITS } from '../../contracts/index.js'
import { isPublicUnicast } from '../policy/address.js'
import type { SendOutcome } from '../udp-contracts.js'
import { withDeadline } from './deadline.js'

const DNS_PORT = 53
/** Questions of one socket being asked at once; the rest are dropped, as a datagram may be. */
export const MAX_QUESTIONS = 32
/** The shortest message there is, a header alone, and the longest question passed on: a name and a few options. */
const HEADER_BYTES = 12
const MAX_QUESTION_BYTES = 1_232
/** How long a server has to answer, counted from when the stream to it is open. */
export const ANSWER_TIMEOUT_MS = 10_000

export interface Question {
  readonly address: string
  readonly port: number
  readonly data: Uint8Array
}

/** Whether a datagram for `address`:`port` can be a DNS question one of these ways carries. A name is no address. */
export function isDnsQuestion (address: string, port: number): boolean {
  return port === DNS_PORT && isPublicUnicast(address)
}

/**
 * The questions of one socket: what `send` says of each, and the asking. A question that is taken is `sent`, and its answer arrives at `answered`, under the question's transaction id, or never does.
 * `ask` hears the question and a copy of its bytes; `ended` is the socket's life, after which nothing is delivered.
 */
export function dnsQuestions<Q extends Question> (
  ask: (question: Q, bytes: Uint8Array, ended: AbortSignal) => Promise<Uint8Array | undefined>,
  ended: AbortSignal,
  answered: (question: Q, answer: Uint8Array) => void
): (question: Q) => SendOutcome {
  let asking = 0
  return (question) => {
    if (ended.aborted) return { sent: false, code: 'closed' }
    if (!isDnsQuestion(question.address, question.port)) return { sent: false, code: 'denied' }
    if (question.data.byteLength < HEADER_BYTES || question.data.byteLength > MAX_QUESTION_BYTES) return { sent: false, code: 'invalid' }
    if (asking >= MAX_QUESTIONS) return { sent: false, code: 'limit' }
    asking += 1
    // A copy: the holder may go on to write in the buffer it sent.
    const sent = new Uint8Array(question.data)
    const id = sent.slice(0, 2)
    ask(question, sent, ended).then((answer) => {
      if (answer === undefined || ended.aborted || answer.byteLength < HEADER_BYTES || answer.byteLength > LIMITS.maxDatagramBytes) return
      // The transaction id is the question's, whatever a provider made of it.
      const data = new Uint8Array(answer)
      data.set(id)
      answered(question, data)
    }).catch(() => {}).finally(() => { asking -= 1 })
    return { sent: true }
  }
}

/** The first message of `socket`, which its two bytes of length lead, or undefined when the stream ends before it is whole. */
function firstMessage (socket: Socket): Promise<Uint8Array | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let held = 0
    let wanted: number | undefined
    const none = (): void => { resolve(undefined) }
    socket.on('error', none)
    socket.once('end', none)
    socket.once('close', none)
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      held += chunk.byteLength
      if (wanted === undefined && held >= 2) wanted = Buffer.concat(chunks).readUInt16BE(0)
      if (wanted !== undefined && held >= wanted + 2) resolve(Buffer.concat(chunks).subarray(2, wanted + 2))
    })
    socket.resume()
  })
}

/**
 * Asks `question` over one stream of its own (RFC 7766): opening it has the time `dialBudgetMs` says, or the direct dial's, and the answer `ANSWER_TIMEOUT_MS` from then. Undefined, or a
 * rejection, is no answer: a stream that would not open, closed early or said nothing in time, and a first message that answers another transaction. The stream is gone when this settles
 * or `ended` fires. `stands` is read once the stream is open, which may take long: a question that is no longer authorised is not written.
 */
export async function askOverStream (open: (signal: AbortSignal) => Promise<Socket>, question: Uint8Array, ended: AbortSignal, stands: () => boolean, dialBudgetMs?: number): Promise<Uint8Array | undefined> {
  const socket = await withDeadline(ended, open, dialBudgetMs)
  const end = (): void => { socket.destroy() }
  const timer = setTimeout(end, ANSWER_TIMEOUT_MS)
  ended.addEventListener('abort', end, { once: true })
  try {
    if (ended.aborted || socket.destroyed || !stands()) return undefined
    const reply = firstMessage(socket)
    const length = Buffer.alloc(2)
    length.writeUInt16BE(question.byteLength)
    socket.write(Buffer.concat([length, question]))
    const answer = await reply
    return answer !== undefined && answer[0] === question[0] && answer[1] === question[1] ? answer : undefined
  } finally {
    clearTimeout(timer)
    ended.removeEventListener('abort', end)
    end()
  }
}
