// One DNS question put to the system's own servers over UDP, and over TCP when the answer is cut short. It sends to
// those servers and nothing else: a UDP socket is connected to one, so no other sender's datagram is read.

import { createSocket } from 'node:dgram'
import { isIP, Socket } from 'node:net'

/** Two tries in all, each this long: a lost packet is retried once, a dead server does not hold a call for long. */
export const CLASSIC_TRIES = 2
export const CLASSIC_TIMEOUT_MS = 5_000
const DNS_PORT = 53

export interface Server { readonly host: string, readonly port: number }

/** `dns.getServers()`'s forms: `1.2.3.4`, `1.2.3.4:5353`, `::1`, `[::1]:5353`. */
export function parseServer (text: string): Server | undefined {
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(text)
  const withPort = /^([0-9.]+):(\d+)$/.exec(text)
  const host = bracketed?.[1] ?? withPort?.[1] ?? text
  const port = Number(bracketed?.[2] ?? withPort?.[2] ?? DNS_PORT)
  return isIP(host.split('%')[0] ?? '') === 0 || port < 1 || port > 65_535 ? undefined : { host, port }
}

/** A failure to get an answer, with Node's `dns` code. */
export class DnsTransportError extends Error {
  constructor (readonly code: string) { super(`DNS question failed: ${code}`) }
}

/** Same id and a response: what a reply must show before it is taken as this question's. */
const answers = (query: Uint8Array, reply: Uint8Array): boolean =>
  reply.length >= 12 && reply[0] === query[0] && reply[1] === query[1] && ((reply[2] ?? 0) & 0x80) !== 0

/** Runs one exchange under the time limit and the caller's signal; `start` answers how to close what it opened. */
async function exchange (signal: AbortSignal, timeoutMs: number, start: (done: (reply: Uint8Array) => void, failed: (code: string) => void) => () => void): Promise<Uint8Array> {
  return await new Promise<Uint8Array>((resolve, reject) => {
    let close = (): void => {}
    let settled = false
    const settle = (act: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      close()
      act()
    }
    const failed = (code: string): void => { settle(() => { reject(new DnsTransportError(code)) }) }
    const onAbort = (): void => { failed('ECANCELLED') }
    const timer = setTimeout(() => { failed('ETIMEOUT') }, timeoutMs)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) { onAbort(); return }
    try {
      close = start((reply) => { settle(() => { resolve(reply) }) }, failed)
    } catch {
      failed('ECONNREFUSED')
    }
  })
}

async function overUdp (server: Server, query: Uint8Array, signal: AbortSignal, timeoutMs: number): Promise<Uint8Array> {
  return await exchange(signal, timeoutMs, (done, failed) => {
    const socket = createSocket(isIP(server.host.split('%')[0] ?? '') === 6 ? 'udp6' : 'udp4')
    let open = true
    // Heard as events, not through `connect`'s callback: that is called for a failure too, which every server is with no network.
    socket.on('error', () => { failed('ECONNREFUSED') })
    socket.on('message', (reply) => { if (answers(query, reply)) done(Uint8Array.from(reply)) })
    socket.on('connect', () => { if (open) socket.send(query, (error) => { if (error !== null) failed('ECONNREFUSED') }) })
    socket.connect(server.port, server.host)
    return () => { open = false; socket.close() }
  })
}

async function overTcp (server: Server, query: Uint8Array, signal: AbortSignal, timeoutMs: number): Promise<Uint8Array> {
  return await exchange(signal, timeoutMs, (done, failed) => {
    const socket = new Socket()
    let held = Buffer.alloc(0)
    socket.on('error', () => { failed('ECONNREFUSED') })
    socket.on('close', () => { failed('EBADRESP') })
    socket.on('data', (chunk) => {
      // At most one message of 65,535 bytes and its two-byte length is ever held.
      held = Buffer.concat([held, chunk])
      if (held.length < 2) return
      const length = held.readUInt16BE(0)
      if (held.length < length + 2) return
      const reply = Uint8Array.from(held.subarray(2, length + 2))
      if (answers(query, reply)) done(reply)
      else failed('EBADRESP')
    })
    socket.connect(server.port, server.host, () => {
      const framed = Buffer.alloc(query.length + 2)
      framed.writeUInt16BE(query.length, 0)
      framed.set(query, 2)
      socket.write(framed)
    })
    return () => { socket.destroy() }
  })
}

/** A server that answers "failed" or "refused" is worth a second try elsewhere; its answer stands if none is better. */
const worthAnotherTry = (reply: Uint8Array): boolean => [2, 5].includes((reply[3] ?? 0) & 0x0f)

export async function askServers (servers: readonly string[], query: Uint8Array, signal: AbortSignal, timeoutMs: number = CLASSIC_TIMEOUT_MS): Promise<Uint8Array> {
  const usable = servers.map(parseServer).filter((server): server is Server => server !== undefined)
  if (usable.length === 0) throw new DnsTransportError('ECONNREFUSED')
  let refused: Uint8Array | undefined
  let failure: unknown
  for (let attempt = 0; attempt < CLASSIC_TRIES; attempt += 1) {
    const server = usable[attempt % usable.length] as Server
    try {
      let reply = await overUdp(server, query, signal, timeoutMs)
      if (((reply[2] ?? 0) & 0x02) !== 0) reply = await overTcp(server, query, signal, timeoutMs)
      if (!worthAnotherTry(reply)) return reply
      refused = reply
    } catch (error) {
      if (signal.aborted) throw error
      failure = error
    }
  }
  if (refused !== undefined) return refused
  throw failure
}
