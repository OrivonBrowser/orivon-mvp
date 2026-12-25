// The search of the local network for a UPnP router (SSDP M-SEARCH), in Orivon's own words. The library's search reads each datagram in a socket
// event where a throw ends the whole process, and throws on a datagram it does not expect, so it is not run: a reply is read here, where a
// datagram that is not the answer to this search is ignored.

import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import { EventEmitter, on } from 'node:events'
import { networkInterfaces } from 'node:os'

/** The device the library's gateways are (UPnP's Internet Gateway Device, version 2). */
export const GATEWAY_DEVICE = 'urn:schemas-upnp-org:device:InternetGatewayDevice:2'
const MULTICAST = { address: '239.255.255.250', port: 1900 }
/** UDP may lose the first. */
const REPEAT_MS = 1000
/** Any device may answer: the most descriptions one search asks a caller to read. */
export const MAX_DEVICES = 16

export interface SearchOptions {
  /** A test's router, asked instead of the multicast group from the addresses of `sources`. */
  readonly target?: { readonly address: string, readonly port: number }
  /** This computer's addresses the search is sent from; every IPv4 one on a network by default. */
  readonly sources?: readonly string[]
}

/** The description address a reply names; undefined for anything that is not a gateway's answer to this search. */
export function locationOf (datagram: Buffer): URL | undefined {
  const [status, ...lines] = datagram.toString('utf8').split(/\r?\n/u)
  if (status?.trim() !== 'HTTP/1.1 200 OK') return undefined
  const headers = new Map(lines.map((line) => {
    const colon = line.indexOf(':')
    return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()] as const
  }))
  if (headers.get('st') !== GATEWAY_DEVICE) return undefined
  try {
    const url = new URL(headers.get('location') ?? '')
    return url.protocol === 'http:' ? url : undefined
  } catch {
    return undefined
  }
}

const networkSources = (): string[] => Object.values(networkInterfaces()).flatMap((all) => all ?? [])
  .filter((one) => !one.internal && one.family === 'IPv4' && !one.address.startsWith('169.254.'))
  .map((one) => one.address)

/** The description addresses of the gateways that answer, each once, until `signal` ends. */
export async function * searchGateways (signal: AbortSignal, options: SearchOptions = {}): AsyncGenerator<URL> {
  const target = options.target ?? MULTICAST
  const sources = options.sources ?? networkSources()
  if (sources.length === 0 || signal.aborted) return
  const found = new EventEmitter()
  const answers = on(found, 'location', { signal })
  const request = Buffer.from(['M-SEARCH * HTTP/1.1', `HOST: ${MULTICAST.address}:${String(MULTICAST.port)}`, 'MAN: "ssdp:discover"', 'MX: 1', `ST: ${GATEWAY_DEVICE}`, '', ''].join('\r\n'))
  const sockets: Socket[] = []
  const timers: Array<ReturnType<typeof setTimeout>> = []
  for (const source of sources) {
    const socket = createSocket({ type: 'udp4' })
    sockets.push(socket)
    // An interface that cannot send finds nothing; the others are still asked.
    socket.on('error', () => {})
    socket.on('message', (message) => {
      const url = locationOf(message)
      if (url !== undefined) found.emit('location', url)
    })
    socket.bind(0, source, () => {
      try {
        if (options.target === undefined) socket.setMulticastInterface(source)
        const send = (): void => { socket.send(request, target.port, target.address, () => {}) }
        send()
        timers.push(setTimeout(send, REPEAT_MS))
      } catch {
        // As above.
      }
    })
  }
  const seen = new Set<string>()
  try {
    for await (const [url] of answers as AsyncIterable<[URL]>) {
      if (seen.has(url.href)) continue
      seen.add(url.href)
      yield url
      if (seen.size >= MAX_DEVICES) return
    }
  } catch (error) {
    if (!signal.aborted) throw error
  } finally {
    for (const timer of timers) clearTimeout(timer)
    for (const socket of sockets) {
      try { socket.close() } catch { /* already closed */ }
    }
  }
}
