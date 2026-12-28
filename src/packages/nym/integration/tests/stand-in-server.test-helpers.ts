// A server on loopback that records what reached it, and a `connectSecure` that dials it in plain TCP whatever name is asked for, so a test
// reads the request a gateway or the directory would get.
import { createHash } from 'node:crypto'
import { createServer, connect as netConnect } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { Duplex } from 'node:stream'
import type { SecureTcpSocket, SecureConnectOptions } from '../../../../contracts/index.js'
import type { ConnectSecure } from '../page-network.js'

export interface StandIn {
  readonly port: number
  /** The head of each request that arrived, as its lines. */
  readonly requests: string[][]
  readonly asked: SecureConnectOptions[]
  readonly connect: ConnectSecure
  readonly close: () => Promise<void>
}

export type Answer = (socket: Socket, head: string[], rest: Buffer) => void

export const answerText = (status: string, headers: string[], body: string | Buffer): Answer => (socket) => {
  socket.write(`HTTP/1.1 ${status}\r\n${headers.join('\r\n')}${headers.length === 0 ? '' : '\r\n'}\r\n`)
  socket.end(body)
}

/** Takes a WebSocket opening, and hands what follows to `talk`. */
export const upgrade = (talk: (socket: Socket) => void = () => {}): Answer => (socket, head) => {
  const key = head.find((line) => line.startsWith('sec-websocket-key:'))?.split(': ')[1] ?? ''
  const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  talk(socket)
}

export async function standIn (answer: Answer): Promise<StandIn> {
  const requests: string[][] = []
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    let held = Buffer.alloc(0)
    const read = (chunk: Buffer): void => {
      held = Buffer.concat([held, chunk])
      const end = held.indexOf('\r\n\r\n')
      if (end < 0) return
      socket.off('data', read)
      const head = held.subarray(0, end).toString('latin1').split('\r\n')
      requests.push(head)
      answer(socket, head, held.subarray(end + 4))
    }
    socket.on('data', read)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = (server.address() as AddressInfo).port
  const asked: SecureConnectOptions[] = []
  return {
    port,
    requests,
    asked,
    connect: async (options) => {
      asked.push(options)
      const socket = netConnect(port, '127.0.0.1')
      await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
      socket.on('error', () => {})
      const { readable, writable } = Duplex.toWeb(socket)
      return { readable, writable, close: async () => { socket.destroy() } } as unknown as SecureTcpSocket
    },
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}
