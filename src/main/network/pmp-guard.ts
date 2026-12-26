// What the library's NAT-PMP client is missing, put around its gateway: it reads fixed offsets of any datagram that reaches its port,
// whoever sent it, inside the socket's event, and reports a socket error to nobody, and either ends the whole process. Its socket and
// message handler are members of the library's gateway; a library whose members are not as read here is refused, never trusted.

import type { Gateway } from '@achingbrain/nat-port-mapper'
import type { EventEmitter } from 'node:events'

interface PmpMembers {
  readonly socket?: EventEmitter & { close: () => void }
  readonly onMessage?: (message: Buffer, from: unknown) => void
  readonly queue?: unknown[]
  readonly refreshIntervals?: Map<unknown, ReturnType<typeof setTimeout>>
}

/** The port a router answers NAT-PMP from. */
export const PMP_PORT = 5351
/** A successful answer to the address question, and to a mapping; any answer has the first eight bytes. */
const ADDRESS_BYTES = 12
const MAPPING_BYTES = 16
const HEADER_BYTES = 8

/** Whether `message` is long enough for the client to read it whole. */
export function readable (message: Buffer): boolean {
  if (message.length < HEADER_BYTES) return false
  if (message.readUInt16BE(2) !== 0) return true
  const op = message.readUInt8(1)
  return message.length >= (op === 128 ? ADDRESS_BYTES : MAPPING_BYTES)
}

/** A mapping's answer, when `message` is one: the lifetime the router gave in seconds, which may be shorter than the one asked for and which the library keeps to itself. */
const grantedLifetime = (message: Buffer): number | undefined =>
  message.length >= MAPPING_BYTES && message.readUInt8(1) > 128 && message.readUInt16BE(2) === 0 ? message.readUInt32BE(12) : undefined

/** Makes `gateway` hear only its router's whole answers, and a socket error only mean that nothing was mapped; `onLease` is told the lifetime of each mapping it answers. False: nothing was guarded. */
export function guardPmpGateway (gateway: Gateway, onLease?: (seconds: number) => void): boolean {
  const members = gateway as unknown as PmpMembers & { readonly on?: (event: string, listener: () => void) => void }
  const { socket, onMessage } = members
  if (socket === undefined || typeof onMessage !== 'function' || typeof members.on !== 'function') return false
  members.on('error', () => {})
  socket.removeAllListeners('message')
  socket.on('message', (message: Buffer, from: { address: string, port: number }) => {
    if (from.address !== gateway.host || from.port !== PMP_PORT || !readable(message)) return
    const lifetime = grantedLifetime(message)
    if (lifetime !== undefined) onLease?.(lifetime)
    try {
      onMessage.call(gateway, message, from)
    } catch {
      // Nonsense from a router is no answer.
    }
  })
  return true
}

/** Lets go of what a gateway's `stop` leaves open when a router does not answer it: its socket, its queue and its refresh timers. */
export function dropPmpGateway (gateway: Gateway): void {
  const { socket, queue, refreshIntervals } = gateway as unknown as PmpMembers
  queue?.splice(0)
  for (const timer of refreshIntervals?.values() ?? []) clearTimeout(timer)
  refreshIntervals?.clear()
  try { socket?.close() } catch { /* already closed */ }
}
