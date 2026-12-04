// A kept connection never outlives the grant or the route that allowed it,
// and never serves another page, another host or a caller the page's own
// fetch would refuse. The broker ends a socket when its grant is revoked or
// its origin's route changes; these tests play that ending (`fail`) and
// check that the pool hears it, drops the socket, and that a request after
// it is checked by the dial again, as a first request is.
import { describe, expect, it, vi } from 'vitest'
import { bytes, fakeSocket, fakeTarget, installRouted, refusal, settle } from './routed.test-helpers.js'
import type { FakeSocket } from './routed.test-helpers.js'
import type { FetchRouteSocket, FetchRouteTarget } from '../types.js'

const ORIGIN = { origin: 'https://app.example', href: 'https://app.example/' }

interface Page {
  readonly target: FetchRouteTarget
  readonly sockets: FakeSocket[]
  readonly native: ReturnType<typeof vi.fn>
  /** From now on every dial is refused with `code`, as the broker refuses an origin whose grant is gone. */
  refuseDials: (code: string) => void
}

/** A page of its own, with its own dialler and its own native fetch. */
function page (opts: { callerIsPage?: () => boolean } = {}): Page {
  const sockets: FakeSocket[] = []
  let refused: string | undefined
  const connectSecure = async (): Promise<FetchRouteSocket> => {
    if (refused !== undefined) throw refusal(refused)
    const socket = fakeSocket([], true)
    sockets.push(socket)
    return socket
  }
  const native = vi.fn(async () => new Response('native'))
  const target = fakeTarget({ connectSecure, location: ORIGIN, nativeFetch: native, ...(opts.callerIsPage === undefined ? {} : { callerIsPage: opts.callerIsPage }) })
  installRouted(target)
  return { target, sockets, native, refuseDials: (code) => { refused = code } }
}

function reply (socket: FakeSocket, text: string): void {
  socket.push(bytes(`HTTP/1.1 200 OK\r\nContent-Length: ${text.length}\r\n\r\n${text}`))
}

async function get (p: Page, url: string, at: number): Promise<string> {
  const pending = p.target.fetch!(url)
  await settle()
  reply(p.sockets[at]!, 'ok')
  return await (await pending).text()
}

describe('a kept connection and the grant', () => {
  it('ends the moment the broker ends it for a revoked grant, and the next request is checked by the dial again', async () => {
    const p = page()
    await get(p, 'https://api.example/1', 0)
    const written = p.sockets[0]!.written.length
    p.sockets[0]!.fail(refusal('revoked'))
    p.refuseDials('denied')
    await settle()
    expect(p.sockets[0]!.closed).toBe(true)
    // No grant now: the request takes the page's own fetch, as a host never granted does, and no byte goes on the old socket.
    expect(await (await p.target.fetch!('https://api.example/2')).text()).toBe('native')
    expect(p.native).toHaveBeenCalledTimes(1)
    expect(p.sockets).toHaveLength(1)
    expect(p.sockets[0]!.written).toHaveLength(written)
  })

  it('sends nothing on a connection the broker has closed that the page has not heard of yet, and falls back as a request with no grant does', async () => {
    const p = page()
    await get(p, 'https://api.example/1', 0)
    const written = p.sockets[0]!.written.length
    p.sockets[0]!.breakWrites(refusal('revoked'))
    p.refuseDials('denied')
    expect(await (await p.target.fetch!('https://api.example/2')).text()).toBe('native')
    expect(p.native).toHaveBeenCalledTimes(1)
    expect(p.sockets[0]!.written).toHaveLength(written)
    expect(p.sockets[0]!.closed).toBe(true)
  })

  it('answers a request taken from the pool when the socket is ended before its answer, on a new connection the dial grants again', async () => {
    const p = page()
    await get(p, 'https://api.example/1', 0)
    const pending = p.target.fetch!('https://api.example/2')
    await settle()
    expect(p.sockets).toHaveLength(1)
    p.sockets[0]!.fail(refusal('revoked'))
    await settle()
    expect(p.sockets).toHaveLength(2)
    reply(p.sockets[1]!, 'again')
    expect(await (await pending).text()).toBe('again')
  })

  it('ends every kept connection of the origin when the broker drops them together, as a change of route does', async () => {
    const p = page()
    for (const [n, host] of ['a', 'b', 'c'].entries()) await get(p, `https://${host}.example/`, n)
    for (const socket of p.sockets) socket.fail(refusal('closed'))
    await settle()
    expect(p.sockets.every((s) => s.closed)).toBe(true)
    const written = p.sockets.map((s) => s.written.length)
    const pending = Promise.all(['a', 'b', 'c'].map(async (host) => await p.target.fetch!(`https://${host}.example/`)))
    await settle()
    expect(p.sockets).toHaveLength(6)
    for (const socket of p.sockets.slice(3)) reply(socket, 'new')
    await Promise.all((await pending).map(async (r) => await r.text()))
    expect(p.sockets.slice(0, 3).map((s) => s.written.length)).toEqual(written)
  })
})

describe('a kept connection and who may use it', () => {
  it('is never shared with another page, even for the same address', async () => {
    const one = page()
    const two = page()
    await get(one, 'https://api.example/1', 0)
    await get(two, 'https://api.example/2', 0)
    expect(one.sockets).toHaveLength(1)
    expect(two.sockets).toHaveLength(1)
    expect(one.sockets[0]!.sent).not.toContain('GET /2 ')
    expect(two.sockets[0]!.sent).not.toContain('GET /1 ')
  })

  it('is not used by a caller the page\'s own fetch would refuse, which takes the native path', async () => {
    let isPage = true
    const p = page({ callerIsPage: () => isPage })
    await get(p, 'https://api.example/1', 0)
    isPage = false
    expect(await (await p.target.fetch!('https://api.example/2')).text()).toBe('native')
    expect(p.native).toHaveBeenCalledTimes(1)
    expect(p.sockets).toHaveLength(1)
    expect(p.sockets[0]!.sent).not.toContain('GET /2 ')
    isPage = true
    expect(await get(p, 'https://api.example/3', 0)).toBe('ok')
    expect(p.sockets).toHaveLength(1)
  })

  it('is not used by a request to another host, scheme or port, though the page holds one to the first', async () => {
    const p = page()
    await get(p, 'https://api.example/1', 0)
    const pending = p.target.fetch!('https://api.example:8443/2')
    await settle()
    expect(p.sockets).toHaveLength(2)
    expect(p.sockets[0]!.sent).not.toContain('GET /2 ')
    reply(p.sockets[1]!, 'other')
    expect(await (await pending).text()).toBe('other')
  })
})
