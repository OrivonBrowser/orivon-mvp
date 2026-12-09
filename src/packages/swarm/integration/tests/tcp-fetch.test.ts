import { describe, expect, it } from 'vitest'
import type { TcpSocket } from '../../../../contracts/index.js'
import { SEND_PIECE_BYTES, createTcpFetch } from '../tcp-fetch.js'
import type { Connect } from '../tcp-fetch.js'

/** A connection that sends back `answer` once the request is written, and records the bytes of the request, the pieces they came in and the address asked. */
function serving (answer: string | readonly string[]): { connect: Connect, written: () => string, pieces: () => number[], dialed: Array<{ host: string, port: number }>, closed: () => boolean } {
  const chunks = typeof answer === 'string' ? [answer] : answer
  const request: Uint8Array[] = []
  let closed = false
  const dialed: Array<{ host: string, port: number }> = []
  const connect: Connect = async ({ host, port }) => {
    dialed.push({ host, port })
    let next = 0
    return {
      readable: new ReadableStream<Uint8Array>({ pull: (controller) => { const chunk = chunks[next]; next += 1; if (chunk === undefined) controller.close(); else controller.enqueue(new TextEncoder().encode(chunk)) } }),
      writable: new WritableStream<Uint8Array>({ write: (bytes) => { request.push(bytes) } }),
      close: async () => { closed = true }
    } as unknown as TcpSocket
  }
  return { connect, written: () => request.map((bytes) => new TextDecoder('latin1').decode(bytes)).join(''), pieces: () => request.map((bytes) => bytes.byteLength), dialed, closed: () => closed }
}

describe('a request of the page to its node over a connection the browser lent it', () => {
  it('writes one HTTP request with the headers it was given, and reads a status, headers and a body of a known length', async () => {
    const rig = serving('HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nContent-Length: 11\r\n\r\n{"ok":true}')
    const response = await createTcpFetch(rig.connect)('http://localhost:1633/bzz', { method: 'POST', headers: { 'swarm-postage-batch-id': 'ab', 'content-type': 'application/x-tar' }, body: 'tar' })
    expect(rig.dialed).toEqual([{ host: 'localhost', port: 1633 }])
    expect(rig.written()).toBe('POST /bzz HTTP/1.1\r\nHost: localhost:1633\r\nConnection: close\r\nContent-Length: 3\r\ncontent-type: application/x-tar\r\nswarm-postage-batch-id: ab\r\n\r\ntar')
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ ok: true })
    expect(rig.closed()).toBe(true)
  })

  it('sends a body of bytes in pieces of the size the connection takes, with the length it has', async () => {
    const rig = serving('HTTP/1.1 201 Created\r\nContent-Length: 0\r\n\r\n')
    const body = new Uint8Array(SEND_PIECE_BYTES * 2 + 10).fill(65)
    await createTcpFetch(rig.connect)('http://localhost:1633/bzz', { method: 'POST', body: body as unknown as BodyInit })
    expect(rig.pieces().slice(1)).toEqual([SEND_PIECE_BYTES, SEND_PIECE_BYTES, 10])
    expect(rig.written()).toContain(`Content-Length: ${String(body.byteLength)}\r\n`)
  })

  it('reads a chunked body, and a body that arrives in pieces', async () => {
    const rig = serving(['HTTP/1.1 200 OK\r\nTransfer-Enc', 'oding: chunked\r\n\r\n5\r\n{"a":\r\n', '2\r\n1}\r\n0\r\n\r\n'])
    expect(await (await createTcpFetch(rig.connect)('http://localhost:1633/stamps')).json()).toEqual({ a: 1 })
  })

  it('says nothing came for an answer that is not HTTP, is cut short or is too long, and for an address that is not http', async () => {
    await expect(createTcpFetch(serving('hello\r\n\r\nthere').connect)('http://127.0.0.1:1/')).rejects.toThrow(/not HTTP/)
    await expect(createTcpFetch(serving('HTTP/1.1 200 OK\r\nContent-Length: 4').connect)('http://127.0.0.1:1/')).rejects.toThrow(/cut short/)
    await expect(createTcpFetch(serving('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nab').connect)('http://127.0.0.1:1/')).rejects.toThrow(/cut short/)
    await expect(createTcpFetch(serving('HTTP/1.1 200 OK\r\n\r\n').connect)('https://node.test/')).rejects.toThrow(/only an http address/)
  })

  it('connects to nothing for a request that is wrong: a header with a line break, a body of another kind', async () => {
    const rig = serving('HTTP/1.1 200 OK\r\n\r\n')
    await expect(createTcpFetch(rig.connect)('http://localhost:1633/stamps', { headers: { 'x-note': 'a\r\nb: c' } })).rejects.toThrow()
    await expect(createTcpFetch(rig.connect)('http://localhost:1633/bzz', { method: 'POST', body: new FormData() })).rejects.toThrow(/text or bytes/)
    expect(rig.dialed).toEqual([])
    expect(rig.written()).toBe('')
  })

  it('leaves out of the request any header that would change how it is framed', async () => {
    const rig = serving('HTTP/1.1 204 No Content\r\n\r\n')
    const response = await createTcpFetch(rig.connect)('http://localhost:1633/x', { headers: { host: 'evil.test', 'transfer-encoding': 'chunked', 'x-note': 'kept' } })
    expect(rig.written()).not.toMatch(/evil\.test|transfer-encoding/iu)
    expect(rig.written()).toContain('x-note: kept\r\n')
    expect(response.status).toBe(204)
  })
})
