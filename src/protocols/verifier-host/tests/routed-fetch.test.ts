// The fetch through a tunnel profile's front, against a stand-in front on loopback that answers the CONNECT itself.

import { createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_IDLE_TIMEOUT_MS, createRoutedFetch } from '../routed-fetch.js'
import { TUNNEL_PROFILE, ceilingWait } from '../../route-pace.js'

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

describe('how long a routed fetch waits by itself', () => {
  it('is never shorter than a tunnel may be given for a block, which the caller\'s own signal holds it to', () => {
    expect(DEFAULT_IDLE_TIMEOUT_MS).toBeGreaterThanOrEqual(ceilingWait(TUNNEL_PROFILE, 30_000))
  })
})

describe('a burst of routed fetches before the tunnel has answered the first', () => {
  const answerAll = (socket: Socket, request: string): void => {
    for (let n = request.split('\r\n\r\n').length - 1; n > 0; n--) socket.write('HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok')
  }

  it('opens no more streams to a server than its limit, and answers every request', async () => {
    let connects = 0
    const { port } = await startFront(answerAll, 100, () => { connects++ })
    const fetch = createRoutedFetch({ ...through(port), maxSockets: 4 })
    const bodies = await Promise.all(Array.from({ length: 30 }, async (_, at) => await (await fetch(`http://site.example/${String(at)}`, undefined)).text()))
    expect(bodies).toEqual(Array.from({ length: 30 }, () => 'ok'))
    expect(connects).toBeLessThanOrEqual(4)
  }, 10_000)

  it('keeps to the tunnel\'s limit across many servers, and then serves the rest without waiting for an idle stream to close', async () => {
    let connects = 0
    const { port } = await startFront(answerAll, 500, () => { connects++ })
    const fetch = createRoutedFetch(through(port))
    const all = Promise.all(Array.from({ length: 50 }, async (_, at) => await (await fetch(`http://s${String(at)}.example/`, undefined)).text()))
    await new Promise((resolve) => { setTimeout(resolve, 250) })
    expect(connects).toBe(32)
    expect(await all).toHaveLength(50)
  }, 10_000)

  it('drops a request that is called off while it waits its turn, and lets the next one through', async () => {
    const { port } = await startFront(answerAll, 100)
    const fetch = createRoutedFetch({ ...through(port), maxSockets: 1 })
    const first = fetch('http://site.example/1', undefined)
    const called = new AbortController()
    const second = fetch('http://site.example/2', { signal: called.signal })
    const third = fetch('http://site.example/3', undefined)
    called.abort(new Error('no longer wanted'))
    await expect(second).rejects.toThrow('no longer wanted')
    expect(await (await first).text()).toBe('ok')
    expect(await (await third).text()).toBe('ok')
  }, 10_000)
})
