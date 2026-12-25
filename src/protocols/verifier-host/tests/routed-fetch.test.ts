// The fetch through a tunnel profile's front, against a stand-in front on loopback that answers the CONNECT itself.

import { createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createRoutedFetch } from '../routed-fetch.js'

interface Front {
  readonly server: Server
  readonly port: number
}

const open = new Set<Socket>()
let front: Front | undefined

/** A front that answers each CONNECT 200 after `delayMs`, then hands what follows to `answer`. */
async function startFront (answer: (socket: Socket, request: string) => void, delayMs = 0, onConnect: () => void = () => {}): Promise<Front> {
  const server = createServer((socket) => {
    open.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => { open.delete(socket) })
    socket.once('data', () => {
      onConnect()
      setTimeout(() => {
        socket.write('HTTP/1.1 200 Connection established\r\n\r\n')
        socket.on('data', (data) => { answer(socket, data.toString('latin1')) })
      }, delayMs)
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  front = { server, port: address.port }
  return front
}

afterEach(async () => {
  for (const socket of open) socket.destroy()
  if (front !== undefined) await new Promise<void>((resolve) => { front!.server.close(() => { resolve() }) })
  front = undefined
})

const through = (port: number): { front: () => { port: number, username: string, password: string }, allowHttp: true } =>
  ({ front: () => ({ port, username: 'u', password: 'p' }), allowHttp: true })

describe('a routed fetch whose far end stops after the headers', () => {
  it('fails after the idle timeout, on a connection\'s first request', async () => {
    const { port } = await startFront((socket) => { socket.write('HTTP/1.1 200 OK\r\ncontent-length: 10\r\n\r\nhalf') })
    const response = await createRoutedFetch({ ...through(port), idleTimeoutMs: 200 })('http://site.example/file', undefined)
    await expect(response.text()).rejects.toThrow()
  }, 5_000)

  it('leaves an answer that keeps arriving alone', async () => {
    const { port } = await startFront((socket) => {
      socket.write('HTTP/1.1 200 OK\r\ncontent-length: 3\r\n\r\n')
      let sent = 0
      const timer = setInterval(() => { socket.write('x'); if (++sent === 3) clearInterval(timer) }, 100)
    })
    const response = await createRoutedFetch({ ...through(port), idleTimeoutMs: 400 })('http://site.example/file', undefined)
    expect(await response.text()).toBe('xxx')
  }, 5_000)
})
