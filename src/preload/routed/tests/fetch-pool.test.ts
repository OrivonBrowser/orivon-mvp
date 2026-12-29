// The routed fetch keeps a connection a request has finished with, for the
// next request to the same scheme, host and port: when it is kept, how many
// are kept and for how long, and which endings never keep one.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ROUTED_IDLE_TIMEOUT_MS } from '../core.js'
import { ROUTED_POOL_IDLE_MS, ROUTED_POOL_MAX, ROUTED_POOL_PER_HOST } from '../dial.js'
import { bytes, fakeSocket, fakeTarget, installRouted, refusal, settle } from './routed.test-helpers.js'
import type { FakeSocket } from './routed.test-helpers.js'
import type { FetchRouteTarget } from '../types.js'

afterEach(() => { vi.useRealTimers() })

interface Rig {
  readonly target: FetchRouteTarget
  readonly sockets: FakeSocket[]
  /** Every dial, refused ones too, as `scheme://host:port`. */
  readonly dials: string[]
}

/** A dialler whose sockets stay open for the test to answer. With `allowance`, a dial past that many open sockets is refused 'limit', as the broker refuses it. */
function rig (allowance = Infinity): Rig {
  const sockets: FakeSocket[] = []
  const dials: string[] = []
  const dialler = (scheme: string) => async ({ host, port }: { host: string, port: number }): Promise<FakeSocket> => {
    dials.push(`${scheme}://${host}:${port}`)
    if (sockets.filter((s) => !s.closed).length >= allowance) throw refusal('limit')
    const socket = fakeSocket([], true)
    sockets.push(socket)
    return socket
  }
  const target = fakeTarget({ connect: dialler('tcp'), connectSecure: dialler('tls') })
  installRouted(target)
  return { target, sockets, dials }
}

function reply (socket: FakeSocket, text: string, head = ''): void {
  socket.push(bytes(`HTTP/1.1 200 OK\r\n${head}Content-Length: ${text.length}\r\n\r\n${text}`))
}

/** One whole request, answered on `sockets[at]`, which the request itself may have just dialled. */
async function get (target: FetchRouteTarget, url: string, sockets: readonly FakeSocket[], at: number, text = 'ok'): Promise<string> {
  const pending = target.fetch!(url)
  await settle()
  reply(sockets[at]!, text)
  return await (await pending).text()
}

const open = (sockets: readonly FakeSocket[]): number => sockets.filter((s) => !s.closed).length

describe('routed fetch -- a kept connection', () => {
  it('serves forty requests to one host on one connection', async () => {
    const { target, sockets, dials } = rig()
    for (let n = 0; n < 40; n++) expect(await get(target, `https://api.example/${n}`, sockets, 0, `r${n}`)).toBe(`r${n}`)
    expect(dials).toEqual(['tls://api.example:443'])
    expect(sockets[0]!.closed).toBe(false)
    expect(sockets[0]!.sent.match(/^GET \/\d+ /gm)).toHaveLength(40)
    expect(sockets[0]!.sent).toContain('Connection: keep-alive')
    expect(sockets[0]!.sent).not.toContain('Connection: close')
  })

  it('keeps a connection apart for each scheme, host and port', async () => {
    const { target, sockets, dials } = rig()
    const urls = ['https://api.example/', 'http://api.example/', 'https://api.example:8443/', 'https://other.example/']
    for (const [n, url] of urls.entries()) await get(target, url, sockets, n)
    expect(dials).toEqual(['tls://api.example:443', 'tcp://api.example:80', 'tls://api.example:8443', 'tls://other.example:443'])
    for (const [n, url] of urls.entries()) await get(target, url, sockets, n)
    expect(dials).toHaveLength(4)
  })

  it('hands a connection a request released to the request that waited for a slot', async () => {
    const { target, sockets } = rig(1)
    const first = target.fetch!('https://api.example/1')
    const second = target.fetch!('https://api.example/2')
    await settle()
    expect(sockets).toHaveLength(1)
    reply(sockets[0]!, 'one')
    expect(await (await first).text()).toBe('one')
    await settle()
    reply(sockets[0]!, 'two')
    expect(await (await second).text()).toBe('two')
    expect(sockets).toHaveLength(1)
    expect(sockets[0]!.sent.match(/^GET \/\d /gm)).toHaveLength(2)
  })

  it('closes the oldest kept connection to take its slot, and never makes the dial wait', async () => {
    const { target, sockets, dials } = rig(2)
    await get(target, 'https://a.example/', sockets, 0)
    await get(target, 'https://b.example/', sockets, 1)
    const pending = target.fetch!('https://c.example/')
    await settle()
    expect(sockets[0]!.closed).toBe(true)
    expect(sockets[1]!.closed).toBe(false)
    expect(dials).toEqual(['tls://a.example:443', 'tls://b.example:443', 'tls://c.example:443', 'tls://c.example:443'])
    reply(sockets[2]!, 'c')
    expect(await (await pending).text()).toBe('c')
  })
})

describe('routed fetch -- the bounds of the pool', () => {
  it(`keeps at most ${ROUTED_POOL_PER_HOST} idle connections to one host, and opens as many as requests run at once`, async () => {
    const { target, sockets } = rig()
    const pending = Array.from({ length: ROUTED_POOL_PER_HOST + 2 }, async (_, n) => await target.fetch!(`https://api.example/${n}`))
    await settle()
    expect(sockets).toHaveLength(ROUTED_POOL_PER_HOST + 2)
    for (const socket of sockets) reply(socket, 'x')
    for (const response of await Promise.all(pending)) await response.text()
    await settle()
    expect(open(sockets)).toBe(ROUTED_POOL_PER_HOST)
    expect(sockets.slice(0, 2).every((s) => s.closed)).toBe(true)
  })

  it.each(['localhost', '127.0.0.1', '[::1]'])('keeps sixteen idle connections to %s, a server on this computer, and uses them again', async (host) => {
    const { target, sockets } = rig()
    const burst = async (): Promise<void> => {
      const pending = Array.from({ length: 16 }, async (_, n) => await target.fetch!(`http://${host}:24451/${n}`))
      await settle()
      for (const socket of sockets) if (!socket.closed) reply(socket, 'ok')
      for (const response of await Promise.all(pending)) await response.text()
      await settle()
    }
    await burst()
    await burst()
    expect(sockets).toHaveLength(16)
    expect(open(sockets)).toBe(16)
  })

  it('gives the oldest idle connection to a server on this computer up to a dial the allowance refuses', async () => {
    const { target, sockets } = rig(2)
    await get(target, 'http://localhost:24451/a', sockets, 0)
    await get(target, 'http://127.0.0.1:24451/b', sockets, 1)
    await get(target, 'https://api.example/', sockets, 2)
    expect(sockets[0]!.closed).toBe(true)
    expect(open(sockets)).toBe(2)
  })

  it(`keeps at most ${ROUTED_POOL_MAX} idle connections in all, the oldest going first`, async () => {
    const { target, sockets } = rig()
    for (let n = 0; n < ROUTED_POOL_MAX + 3; n++) await get(target, `https://h${n}.example/`, sockets, n)
    await settle()
    expect(open(sockets)).toBe(ROUTED_POOL_MAX)
    expect(sockets.slice(0, 3).every((s) => s.closed)).toBe(true)
  })

  it(`closes a connection idle for ${ROUTED_POOL_IDLE_MS} ms`, async () => {
    vi.useFakeTimers()
    const { target, sockets } = rig()
    const pending = target.fetch!('https://api.example/1')
    await vi.advanceTimersByTimeAsync(1)
    reply(sockets[0]!, 'one')
    await (await pending).text()
    await vi.advanceTimersByTimeAsync(ROUTED_POOL_IDLE_MS - 1)
    expect(sockets[0]!.closed).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(sockets[0]!.closed).toBe(true)
    const next = target.fetch!('https://api.example/2')
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(2)
    reply(sockets[1]!, 'two')
    expect(await (await next).text()).toBe('two')
  })

  it('restarts the idle time with each use', async () => {
    vi.useFakeTimers()
    const { target, sockets } = rig()
    for (let n = 0; n < 3; n++) {
      const pending = target.fetch!(`https://api.example/${n}`)
      await vi.advanceTimersByTimeAsync(1)
      reply(sockets[0]!, 'x')
      await (await pending).text()
      await vi.advanceTimersByTimeAsync(ROUTED_POOL_IDLE_MS - 1000)
    }
    expect(sockets).toHaveLength(1)
    expect(sockets[0]!.closed).toBe(false)
  })
})

describe('routed fetch -- a connection the peer ended', () => {
  it('is dropped from the pool when the peer closes it while idle, and the next request dials', async () => {
    const { target, sockets } = rig()
    await get(target, 'https://api.example/1', sockets, 0)
    const before = sockets[0]!.written.length
    sockets[0]!.end()
    await settle()
    expect(sockets[0]!.closed).toBe(true)
    expect(await get(target, 'https://api.example/2', sockets, 1, 'two')).toBe('two')
    expect(sockets[0]!.written).toHaveLength(before)
  })

  it('is replaced once when the request fails on it before any answer byte, and the body is sent again whole', async () => {
    const { target, sockets, dials } = rig()
    await get(target, 'https://api.example/1', sockets, 0)
    sockets[0]!.breakWrites(new Error('reset by peer'))
    const pending = target.fetch!('https://api.example/2', { method: 'POST', body: 'payload' })
    await settle()
    expect(dials).toHaveLength(2)
    reply(sockets[1]!, 'two')
    expect(await (await pending).text()).toBe('two')
    expect(sockets[1]!.sent).toMatch(/^POST \/2 /)
    expect(sockets[1]!.sent.endsWith('\r\n\r\npayload')).toBe(true)
    expect(sockets[0]!.closed).toBe(true)
  })

  it('is not replaced when it answered an upload before taking all of it, and carries no later request', async () => {
    const { target, sockets, dials } = rig()
    await get(target, 'https://api.example/1', sockets, 0)
    const pending = target.fetch!('https://api.example/2', { method: 'POST', body: new Uint8Array(200 * 1024) })
    sockets[0]!.push(bytes('HTTP/1.1 413 Content Too Large\r\nContent-Length: 3\r\n\r\nbig'))
    // The head is out and the body is not: a write is awaited between the pieces.
    while (!sockets[0]!.sent.includes('POST /2 ')) await Promise.resolve()
    sockets[0]!.breakWrites(new Error('reset by peer'))
    const response = await pending
    expect(response.status).toBe(413)
    expect(await response.text()).toBe('big')
    await settle()
    expect(dials).toHaveLength(1)
    expect(sockets[0]!.closed).toBe(true)
  })

  it('is replaced when it ends before the answer begins, and never a second time', async () => {
    const sockets: FakeSocket[] = []
    const target = fakeTarget({
      connectSecure: async () => {
        const socket = fakeSocket([], true)
        sockets.push(socket)
        if (sockets.length > 1) socket.breakWrites(new Error('reset by peer'))
        return socket
      }
    })
    installRouted(target)
    await get(target, 'https://api.example/1', sockets, 0)
    sockets[0]!.breakWrites(new Error('reset by peer'))
    await expect(target.fetch!('https://api.example/2')).rejects.toMatchObject({ name: 'TypeError', message: 'Failed to fetch' })
    expect(sockets).toHaveLength(2)
  })

  it('is not replaced when it is only slow: a request is never sent twice', async () => {
    vi.useFakeTimers()
    const { target, sockets, dials } = rig()
    const first = target.fetch!('https://api.example/1')
    await vi.advanceTimersByTimeAsync(1)
    reply(sockets[0]!, 'one')
    await (await first).text()
    const outcome = target.fetch!('https://api.example/2').catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(ROUTED_IDLE_TIMEOUT_MS + 1)
    expect(await outcome).toMatchObject({ name: 'TypeError', message: 'Failed to fetch' })
    expect(dials).toHaveLength(1)
    expect(sockets[0]!.sent.match(/^GET \/2 /gm)).toHaveLength(1)
  })

  it('is not replaced when a connection dialled for the request itself fails', async () => {
    const sockets: FakeSocket[] = []
    const target = fakeTarget({ connectSecure: async () => { const s = fakeSocket([], true); s.breakWrites(new Error('reset')); sockets.push(s); return s } })
    installRouted(target)
    await expect(target.fetch!('https://api.example/1')).rejects.toMatchObject({ message: 'Failed to fetch' })
    expect(sockets).toHaveLength(1)
  })
})

describe('routed fetch -- what ends a connection instead of keeping it', () => {
  const endings: Array<[string, string, (socket: FakeSocket) => void]> = [
    ['an answer that says Connection: close', 'HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 2\r\n\r\nok', () => {}],
    ['an answer in HTTP/1.0', 'HTTP/1.0 200 OK\r\nContent-Length: 2\r\n\r\nok', () => {}],
    ['a body that ends with the connection', 'HTTP/1.1 200 OK\r\n\r\nok', (socket) => { socket.end() }],
    ['bytes after a body with a length', 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nokEXTRA', () => {}],
    ['bytes after a chunked body', 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n\r\nEXTRA', () => {}]
  ]

  it.each(endings)('%s', async (_name, wire, then) => {
    const { target, sockets } = rig()
    const pending = target.fetch!('https://api.example/1')
    await settle()
    sockets[0]!.push(bytes(wire))
    then(sockets[0]!)
    await (await pending).text()
    await settle()
    expect(sockets[0]!.closed).toBe(true)
    expect(await get(target, 'https://api.example/2', sockets, 1, 'two')).toBe('two')
  })

  it('a request that says Connection: close', async () => {
    const { target, sockets } = rig()
    const pending = target.fetch!('https://api.example/1', { headers: { Connection: 'close' } })
    await settle()
    reply(sockets[0]!, 'ok')
    await (await pending).text()
    await settle()
    expect(sockets[0]!.closed).toBe(true)
    expect(sockets[0]!.sent).toContain('Connection: close')
  })

  it('a body the app cancelled, however much of it was read', async () => {
    const { target, sockets } = rig()
    const pending = target.fetch!('https://api.example/1')
    await settle()
    sockets[0]!.push(bytes('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nhalf'))
    await (await pending).body!.cancel()
    await settle()
    expect(sockets[0]!.closed).toBe(true)
    await get(target, 'https://api.example/2', sockets, 1)
  })

  it('a request its caller aborted while the answer was on its way', async () => {
    const { target, sockets } = rig()
    const controller = new AbortController()
    const pending = target.fetch!('https://api.example/1', { signal: controller.signal })
    await settle()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(sockets[0]!.closed).toBe(true)
  })
})

describe('routed fetch -- what a connection may be kept after', () => {
  it('a HEAD answer and a 204 answer, which carry no body', async () => {
    const { target, sockets } = rig()
    const head = target.fetch!('https://api.example/1', { method: 'HEAD' })
    await settle()
    sockets[0]!.push(bytes('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n'))
    expect((await head).status).toBe(200)
    const none = target.fetch!('https://api.example/2')
    await settle()
    sockets[0]!.push(bytes('HTTP/1.1 204 No Content\r\n\r\n'))
    expect((await none).status).toBe(204)
    expect(sockets).toHaveLength(1)
    expect(sockets[0]!.closed).toBe(false)
  })

  it('a chunked body read in pieces', async () => {
    const { target, sockets } = rig()
    const pending = target.fetch!('https://api.example/1')
    await settle()
    sockets[0]!.push(bytes('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\none\r\n'))
    const response = await pending
    sockets[0]!.push(bytes('3\r\ntwo\r\n0\r\n\r\n'))
    expect(await response.text()).toBe('onetwo')
    expect(await get(target, 'https://api.example/2', sockets, 0)).toBe('ok')
    expect(sockets).toHaveLength(1)
  })

  it('a redirect whose whole body came with its head, followed to the same host on the same connection', async () => {
    const { target, sockets } = rig()
    const pending = target.fetch!('https://api.example/old')
    await settle()
    sockets[0]!.push(bytes('HTTP/1.1 302 Found\r\nLocation: /new\r\nContent-Length: 4\r\n\r\nmove'))
    await settle()
    reply(sockets[0]!, 'moved')
    expect(await (await pending).text()).toBe('moved')
    expect(sockets).toHaveLength(1)
    expect(sockets[0]!.sent).toMatch(/GET \/old[\s\S]*GET \/new/)
  })

  it('a redirect whose body has not all arrived, which is closed instead', async () => {
    const { target, sockets } = rig()
    const pending = target.fetch!('https://api.example/old')
    await settle()
    sockets[0]!.push(bytes('HTTP/1.1 302 Found\r\nLocation: /new\r\nContent-Length: 4\r\n\r\nmo'))
    await settle()
    expect(sockets[0]!.closed).toBe(true)
    reply(sockets[1]!, 'moved')
    expect(await (await pending).text()).toBe('moved')
  })
})
