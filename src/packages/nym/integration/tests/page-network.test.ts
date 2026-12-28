import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pageNetwork } from '../page-network.js'
import { answerText, standIn, upgrade } from './stand-in-server.test-helpers.js'
import type { StandIn, Answer } from './stand-in-server.test-helpers.js'

let server: StandIn | undefined
afterEach(async () => { await server?.close(); server = undefined })
const serve = async (answer: Answer): Promise<StandIn> => (server = await standIn(answer))

/** A page that cannot decode brotli does not ask for it of the directory: an answer it could not read would be no answer. */
const BROTLI = ((): boolean => { try { void new DecompressionStream('brotli' as CompressionFormat); return true } catch { return false } })()

/** What the built-in tunnel sent from its own process (measured on its `fetch` and `WebSocket`): a gateway must be told nothing more. */
const WAS_SENT_BY_FETCH = (port: string): string[] => [`host: ${port}`, 'connection: keep-alive', 'accept: */*', 'accept-language: *', 'sec-fetch-mode: cors', 'user-agent: node', `accept-encoding: ${BROTLI ? 'br, ' : ''}gzip, deflate`]
const WAS_SENT_BY_SOCKET = (host: string): string[] => [`host: ${host}`, 'connection: upgrade', 'upgrade: websocket', 'sec-websocket-key: <key>', 'sec-websocket-version: 13', 'sec-websocket-extensions: permessage-deflate; client_max_window_bits', 'accept: */*', 'accept-language: *', 'sec-fetch-mode: websocket', 'user-agent: node', 'pragma: no-cache', 'cache-control: no-cache', 'accept-encoding: br, gzip, deflate']
const keyless = (lines: string[]): string[] => lines.map((line) => line.replace(/^(sec-websocket-key: ).*/i, '$1<key>'))
const opened = async (socket: WebSocket): Promise<string> => await new Promise((resolve) => { socket.addEventListener('open', () => { resolve('open') }); socket.addEventListener('close', () => { resolve('close') }) })

describe('what a gateway and the directory are told', () => {
  it('sends a request exactly the header lines the built-in tunnel sent, and no origin', async () => {
    const stand = await serve(answerText('200 OK', ['Content-Length: 2'], 'ok'))
    await (await pageNetwork(stand.connect).fetch('https://directory.example/nodes')).text()
    expect(stand.requests[0]).toEqual(['GET /nodes HTTP/1.1', ...WAS_SENT_BY_FETCH('directory.example')])
  })

  it('opens a socket with exactly those lines, in order, and no origin', async () => {
    const stand = await serve(upgrade())
    const socket = new (pageNetwork(stand.connect).WebSocket)('wss://gateway.example:9001/clients')
    expect(await opened(socket)).toBe('open')
    expect(keyless(stand.requests[0] ?? [])).toEqual(['GET /clients HTTP/1.1', ...WAS_SENT_BY_SOCKET('gateway.example:9001')])
    expect(stand.requests[0]?.some((line) => /^(origin|referer|cookie):/i.test(line))).toBe(false)
    expect(stand.asked[0]).toMatchObject({ host: 'gateway.example', port: 9001 })
    socket.close()
  })

  it('passes a socket\'s protocols on', async () => {
    const stand = await serve(upgrade())
    const socket = new (pageNetwork(stand.connect).WebSocket)('wss://gateway.example/', ['nym'])
    await opened(socket)
    expect(stand.requests[0]?.at(-1)).toBe('sec-websocket-protocol: nym')
  })

  it('lets the client\'s own header replace one of the same name, and adds what else it asks', async () => {
    const stand = await serve(answerText('200 OK', ['Content-Length: 0'], ''))
    await pageNetwork(stand.connect).fetch('https://directory.example/', { headers: [['accept', 'application/json'], ['x-module', '1']] })
    expect(stand.requests[0]).toContain('accept: application/json')
    expect(stand.requests[0]).toContain('x-module: 1')
    expect(stand.requests[0]?.filter((line) => line.startsWith('accept:'))).toHaveLength(1)
  })
})

describe('the page\'s fetch', () => {
  it('reads a chunked, compressed answer and gives it the address it came from', async () => {
    const body = gzipSync('the directory')
    const stand = await serve(answerText('200 OK', ['Transfer-Encoding: chunked', 'Content-Encoding: gzip', 'x-kept: yes'], Buffer.concat([Buffer.from(`${body.length.toString(16)}\r\n`), body, Buffer.from('\r\n0\r\n\r\n')])))
    const response = await pageNetwork(stand.connect).fetch('https://directory.example/a?b=1')
    expect([response.status, response.url, response.headers.get('x-kept'), await response.text()]).toEqual([200, 'https://directory.example/a?b=1', 'yes', 'the directory'])
  })

  it('follows a redirect to https and refuses one to plain http, without connecting for it', async () => {
    let asked = 0
    const stand = await serve((socket) => { asked += 1; socket.end(`HTTP/1.1 302 Found\r\nLocation: ${asked === 1 ? 'https://other.example/x' : 'http://other.example/x'}\r\nContent-Length: 0\r\n\r\n`) })
    await expect(pageNetwork(stand.connect).fetch('https://directory.example/')).rejects.toThrow('https addresses only')
    expect(stand.asked.map((each) => each.host)).toEqual(['directory.example', 'other.example'])
  })

  it('refuses a plain http address without connecting', async () => {
    const stand = await serve(answerText('200 OK', [], ''))
    await expect(pageNetwork(stand.connect).fetch('http://directory.example/')).rejects.toThrow('https addresses only')
    expect(stand.asked).toEqual([])
  })

  it('fails an answer cut short, and ends a request that is aborted', async () => {
    const short = await serve(answerText('200 OK', ['Content-Length: 10'], 'abc'))
    await expect(pageNetwork(short.connect).fetch('https://directory.example/')).rejects.toThrow()
    await short.close()
    const silent = await serve(() => {})
    const abort = new AbortController()
    const asked = pageNetwork(silent.connect).fetch('https://directory.example/', { signal: abort.signal })
    await vi.waitFor(() => { expect(silent.requests).toHaveLength(1) })
    abort.abort(new Error('no longer wanted'))
    await expect(asked).rejects.toThrow('no longer wanted')
  })
})

describe('the page\'s WebSocket', () => {
  /** One unmasked frame as a server writes it. */
  const frame = (opcode: number, payload: Buffer): Buffer => Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload])
  /** The payload of a short masked frame of the client's. */
  const unmasked = (bytes: Buffer): { opcode: number, payload: Buffer } => {
    const length = (bytes[1] ?? 0) & 0x7f
    const mask = bytes.subarray(2, 6)
    return { opcode: (bytes[0] ?? 0) & 0x0f, payload: Buffer.from(bytes.subarray(6, 6 + length).map((byte, index) => byte ^ (mask[index % 4] ?? 0))) }
  }

  it('carries text and bytes both ways, answers a ping and closes as the server asks', async () => {
    const received: Array<{ opcode: number, payload: Buffer }> = []
    let server: { write: (bytes: Buffer) => void } | undefined
    const stand = await serve(upgrade((socket) => { server = socket; socket.on('data', (chunk: Buffer) => { received.push(unmasked(chunk)) }) }))
    const socket = new (pageNetwork(stand.connect).WebSocket)('wss://gateway.example/')
    const messages: unknown[] = []
    socket.addEventListener('message', (event) => { messages.push((event as MessageEvent).data) })
    const closed = new Promise<CloseEvent>((resolve) => { socket.addEventListener('close', (event) => { resolve(event as CloseEvent) }) })
    expect(await opened(socket)).toBe('open')
    socket.send(new Uint8Array([1, 2, 3]))
    await vi.waitFor(() => { expect(received).toHaveLength(1) })
    expect([received[0]?.opcode, [...received[0]?.payload ?? []]]).toEqual([2, [1, 2, 3]])
    server?.write(Buffer.concat([frame(1, Buffer.from('hello')), frame(2, Buffer.from([9, 8]))]))
    server?.write(frame(9, Buffer.from('p')))
    await vi.waitFor(() => { expect(received).toHaveLength(2) })
    expect(received[1]?.opcode).toBe(10)
    server?.write(frame(8, Buffer.from([0x03, 0xe8])))
    await vi.waitFor(() => { expect(received).toHaveLength(3) })
    stand.close().catch(() => {})
    const event = await closed
    expect([event.code, event.wasClean]).toEqual([1000, true])
    expect(messages[0]).toBe('hello')
    expect([...new Uint8Array(messages[1] as ArrayBuffer)]).toEqual([9, 8])
  })

  it('fails a server that takes up an extension, which was only offered', async () => {
    const stand = await serve((socket, head) => {
      upgrade()({ write: (text: string) => socket.write(text.replace('\r\n\r\n', '\r\nSec-WebSocket-Extensions: permessage-deflate\r\n\r\n')) } as never, head, Buffer.alloc(0))
    })
    const socket = new (pageNetwork(stand.connect).WebSocket)('wss://gateway.example/')
    expect(await opened(socket)).toBe('close')
  })

  it('refuses an address that is not wss', () => {
    const net = pageNetwork(async () => { throw new Error('not dialled') })
    expect(() => new net.WebSocket('ws://gateway.example/')).toThrow('wss addresses only')
  })

  it('ends with an error and code 1006 when the connection cannot be made', async () => {
    const net = pageNetwork(async () => { throw new Error('denied') })
    const socket = new net.WebSocket('wss://gateway.example/')
    const events: string[] = []
    await new Promise<void>((resolve) => { socket.addEventListener('error', () => { events.push('error') }); socket.addEventListener('close', (event) => { events.push(String((event as CloseEvent).code)); resolve() }) })
    expect(events).toEqual(['error', '1006'])
  })
})
