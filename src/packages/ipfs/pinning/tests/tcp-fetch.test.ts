import { describe, expect, it } from 'vitest'
import type { TcpSocket } from '../../../../contracts/index.js'
import { createTcpFetch } from '../tcp-fetch.js'
import type { Connect } from '../tcp-fetch.js'

/** A connection that sends back `answer` once the request is written, and records the request and the address asked. */
function serving (answer: string | readonly string[]): { connect: Connect, written: () => string, dialed: Array<{ host: string, port: number }>, closed: () => boolean } {
  const chunks = typeof answer === 'string' ? [answer] : answer
  let request = ''
  let closed = false
  const dialed: Array<{ host: string, port: number }> = []
  const connect: Connect = async ({ host, port }) => {
    dialed.push({ host, port })
    let next = 0
    return {
      readable: new ReadableStream<Uint8Array>({ pull: (controller) => { const chunk = chunks[next]; next += 1; if (chunk === undefined) controller.close(); else controller.enqueue(new TextEncoder().encode(chunk)) } }),
      writable: new WritableStream<Uint8Array>({ write: (bytes) => { request += new TextDecoder().decode(bytes) } }),
      close: async () => { closed = true }
    } as unknown as TcpSocket
  }
  return { connect, written: () => request, dialed, closed: () => closed }
}

describe('a request over a connection the page was lent', () => {
  it('writes one HTTP request with the headers it was given, and reads a status, headers and a body of a known length', async () => {
    const rig = serving('HTTP/1.1 202 Accepted\r\nContent-Type: application/json\r\nContent-Length: 11\r\n\r\n{"ok":true}')
    const response = await createTcpFetch(rig.connect)('http://127.0.0.1:9094/pins?cid=a', { method: 'POST', headers: { authorization: 'Bearer abc', 'content-type': 'application/json' }, body: '{"cid":"a"}' })
    expect(rig.dialed).toEqual([{ host: '127.0.0.1', port: 9094 }])
    expect(rig.written()).toBe('POST /pins?cid=a HTTP/1.1\r\nHost: 127.0.0.1:9094\r\nConnection: close\r\nContent-Length: 11\r\nauthorization: Bearer abc\r\ncontent-type: application/json\r\n\r\n{"cid":"a"}')
    expect(response.status).toBe(202)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(await response.json()).toEqual({ ok: true })
    expect(rig.closed()).toBe(true)
  })

  it('reads a chunked body, and a body that arrives in pieces', async () => {
    const rig = serving(['HTTP/1.1 200 OK\r\nTransfer-Enc', 'oding: chunked\r\n\r\n5\r\n{"a":\r\n', '2\r\n1}\r\n0\r\n\r\n'])
    const response = await createTcpFetch(rig.connect)('http://localhost:5001/pins')
    expect(await response.json()).toEqual({ a: 1 })
  })

  it('reads a body that ends where the connection does', async () => {
    const rig = serving('HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nplain')
    expect(await (await createTcpFetch(rig.connect)('http://[::1]:80/')).text()).toBe('plain')
    expect(rig.dialed).toEqual([{ host: '::1', port: 80 }])
  })

  it('says nothing came for an answer that is not HTTP, is cut short or is too long, and for an address that is not http', async () => {
    await expect(createTcpFetch(serving('hello').connect)('http://127.0.0.1:1/')).rejects.toThrow()
    await expect(createTcpFetch(serving('HTTP/1.1 200 OK\r\nContent-Length: 4').connect)('http://127.0.0.1:1/')).rejects.toThrow(/cut short/)
    await expect(createTcpFetch(serving('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nab').connect)('http://127.0.0.1:1/')).rejects.toThrow(/cut short/)
    await expect(createTcpFetch(serving('HTTP/1.1 200 OK\r\n\r\n').connect)('https://pins.test/')).rejects.toThrow(/only an http address/)
  })

  it('leaves out of the request any header that would change how it is framed, and writes nothing for a header value with a line break', async () => {
    const rig = serving('HTTP/1.1 204 No Content\r\n\r\n')
    const response = await createTcpFetch(rig.connect)('http://127.0.0.1:9094/pins/x', { method: 'DELETE', headers: { host: 'evil.test', 'transfer-encoding': 'chunked', 'x-note': 'kept' } })
    expect(rig.written()).not.toMatch(/evil\.test|transfer-encoding/iu)
    expect(rig.written()).toContain('x-note: kept\r\n')
    expect(response.status).toBe(204)
    const refused = serving('HTTP/1.1 204 No Content\r\n\r\n')
    await expect(createTcpFetch(refused.connect)('http://127.0.0.1:9094/pins/x', { headers: { 'x-note': 'a\r\nb: c' } })).rejects.toThrow()
    expect(refused.written()).toBe('')
  })
})
