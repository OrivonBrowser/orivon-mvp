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

/** A connection that takes the request and then says nothing, ending only when the page closes it; `onConnect` runs as the connection is made. */
function silent (onConnect?: () => void): { connect: Connect, closed: () => boolean } {
  let closed = false
  const connect: Connect = async () => {
    onConnect?.()
    return {
      readable: new ReadableStream<Uint8Array>({ pull: async () => await new Promise<void>(() => undefined) }),
      writable: new WritableStream<Uint8Array>({ write: () => undefined }),
      close: async () => { closed = true }
    } as unknown as TcpSocket
  }
  return { connect, closed: () => closed }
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
    expect(refused.dialed).toEqual([])
  })

  it('takes exactly the bytes a Content-Length names, and refuses an answer with fewer', async () => {
    const whole = await createTcpFetch(serving('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nabcdefgh').connect)('http://127.0.0.1:1/')
    expect(await whole.text()).toBe('abcd')
    await expect(createTcpFetch(serving('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabcd').connect)('http://127.0.0.1:1/')).rejects.toThrow(/cut short/)
    const open = await createTcpFetch(serving('HTTP/1.1 200 OK\r\n\r\nabcdefgh').connect)('http://127.0.0.1:1/')
    expect(await open.text()).toBe('abcdefgh')
  })

  it('takes a Content-Length that is not a number for no length at all', async () => {
    for (const length of ['abc', '-1', '4 5', '']) {
      const response = await createTcpFetch(serving(`HTTP/1.1 200 OK\r\nContent-Length: ${length}\r\n\r\nabcdefgh`).connect)('http://127.0.0.1:1/')
      expect(await response.text()).toBe('abcdefgh')
    }
  })

  it('asks for no body from an answer that has none: a HEAD request, and the statuses 204, 205 and 304, whatever length they name', async () => {
    const head = await createTcpFetch(serving('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n').connect)('http://127.0.0.1:1/x', { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe('10')
    for (const status of ['204 No Content', '205 Reset Content', '304 Not Modified']) {
      const response = await createTcpFetch(serving(`HTTP/1.1 ${status}\r\nContent-Length: 10\r\n\r\n`).connect)('http://127.0.0.1:1/x')
      expect(response.status).toBe(Number(status.slice(0, 3)))
      expect(response.body).toBeNull()
    }
  })

  it('rejects with the reason of an abort that ends a read in flight, and never returns what came before it', async () => {
    const rig = silent()
    const controller = new AbortController()
    const reason = new Error('the caller gave up')
    const pending = createTcpFetch(rig.connect)('http://127.0.0.1:9094/pins', { signal: controller.signal })
    setTimeout(() => { controller.abort(reason) }, 10)
    await expect(pending).rejects.toBe(reason)
    expect(rig.closed()).toBe(true)
  })

  it('closes the connection and rejects for a signal that fired while the connection was being made', async () => {
    const controller = new AbortController()
    const reason = new Error('the caller gave up')
    const rig = silent(() => { controller.abort(reason) })
    await expect(createTcpFetch(rig.connect)('http://127.0.0.1:9094/pins', { signal: controller.signal })).rejects.toBe(reason)
    expect(rig.closed()).toBe(true)
  })

  it('refuses a method that is not written in capital letters before it dials anything', async () => {
    const rig = serving('HTTP/1.1 200 OK\r\n\r\n')
    await expect(createTcpFetch(rig.connect)('http://127.0.0.1:9094/pins', { method: 'GET\r\nX: y' })).rejects.toThrow(/capital letters/)
    await expect(createTcpFetch(rig.connect)('http://127.0.0.1:9094/pins', { method: 'get' })).rejects.toThrow(/capital letters/)
    expect(rig.dialed).toEqual([])
    expect(rig.written()).toBe('')
  })

  it('refuses an interim answer, in plain words, and does not take it for the answer', async () => {
    for (const status of ['100 Continue', '101 Switching Protocols', '102 Processing']) {
      await expect(createTcpFetch(serving(`HTTP/1.1 ${status}\r\n\r\n`).connect)('http://127.0.0.1:9094/pins')).rejects.toThrow(/interim/)
    }
  })
})
