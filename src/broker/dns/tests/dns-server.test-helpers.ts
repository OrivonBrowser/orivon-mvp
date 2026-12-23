// A small DNS server on loopback for tests, over UDP and TCP, and the message writer behind it (usable for DNS over
// HTTPS too). Names are written in full unless a record says it points back into the question. Not *.test.ts, so
// vitest does not collect it as a suite.

import { createSocket } from 'node:dgram'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'

export interface FixtureRecord {
  readonly type: number
  readonly data: Uint8Array | readonly number[]
  /** The owner; the asked name (as a pointer back to the question) when absent. */
  readonly name?: string
  readonly ttl?: number
}

export interface FixtureReply {
  readonly rcode?: number
  readonly records?: readonly FixtureRecord[]
  /** Set the truncated bit over UDP, so the client must come back over TCP. */
  readonly truncatedOverUdp?: boolean
  /** Answer nothing at all. */
  readonly silent?: boolean
}

export type Zone = (name: string, type: number) => FixtureReply

export const u16 = (value: number): number[] => [(value >> 8) & 0xff, value & 0xff]

export function wire (name: string): number[] {
  const bytes: number[] = []
  if (name !== '') for (const label of name.split('.')) bytes.push(label.length, ...Buffer.from(label, 'latin1'))
  bytes.push(0)
  return bytes
}

/** The asked name and type, read from a query this repository wrote (no compression in a question). */
export function readQuery (query: Uint8Array): { name: string, type: number, end: number } {
  const labels: string[] = []
  let at = 12
  for (let length = query[at] ?? 0; length !== 0; length = query[at] ?? 0) {
    labels.push(Buffer.from(query.subarray(at + 1, at + 1 + length)).toString('latin1'))
    at += 1 + length
  }
  return { name: labels.join('.').toLowerCase(), type: ((query[at + 1] ?? 0) << 8) | (query[at + 2] ?? 0), end: at + 5 }
}

export function reply (query: Uint8Array, { rcode = 0, records = [] }: FixtureReply, truncated = false): Uint8Array {
  const { end } = readQuery(query)
  const bytes = [query[0] ?? 0, query[1] ?? 0, 0x81 | (truncated ? 0x02 : 0), 0x80 | rcode, ...u16(1), ...u16(truncated ? 0 : records.length), 0, 0, 0, 0, ...query.subarray(12, end)]
  for (const record of truncated ? [] : records) {
    const ttl = record.ttl ?? 300
    bytes.push(...(record.name === undefined ? [0xc0, 12] : wire(record.name)), ...u16(record.type), ...u16(1), ...u16(ttl >>> 16), ...u16(ttl & 0xffff), ...u16(record.data.length), ...record.data)
  }
  return Uint8Array.from(bytes)
}

export interface DnsFixture {
  readonly server: string
  readonly port: number
  /** Every question received, as `udp MX mail.example.net` would be: transport, type number, name. */
  readonly asked: string[]
  close: () => Promise<void>
}

export async function startDnsServer (zone: Zone): Promise<DnsFixture> {
  const asked: string[] = []
  const answer = (query: Uint8Array, transport: 'udp' | 'tcp'): Uint8Array | undefined => {
    const { name, type } = readQuery(query)
    asked.push(`${transport} ${String(type)} ${name}`)
    const found = zone(name, type)
    return found.silent === true ? undefined : reply(query, found, transport === 'udp' && found.truncatedOverUdp === true)
  }
  const tcp = createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', (data) => {
      const bytes = answer(Uint8Array.from(data.subarray(2)), 'tcp')
      if (bytes !== undefined) socket.end(Buffer.from([...u16(bytes.length), ...bytes]))
    })
  })
  await new Promise<void>((resolve) => { tcp.listen(0, '127.0.0.1', resolve) })
  const port = (tcp.address() as AddressInfo).port
  const udp = createSocket('udp4')
  udp.on('message', (query, from) => {
    const bytes = answer(Uint8Array.from(query), 'udp')
    if (bytes !== undefined) udp.send(bytes, from.port, from.address)
  })
  await new Promise<void>((resolve) => { udp.bind(port, '127.0.0.1', resolve) })
  return {
    server: `127.0.0.1:${String(port)}`,
    port,
    asked,
    close: async () => {
      await new Promise<void>((resolve) => { udp.close(() => { resolve() }) })
      await new Promise<void>((resolve) => { tcp.close(() => { resolve() }) })
    }
  }
}
