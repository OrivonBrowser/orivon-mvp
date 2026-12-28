// The connection a front makes for a name the person's order sent to the engine: the name goes to the proxy as a name (an HTTP
// CONNECT to `host:port`, a SOCKS5 domain-name address, SOCKS4a), against real loopback proxies, and a name that could break the
// request it is written into never reaches one.

import { afterEach, describe, expect, it } from 'vitest'
import { startSocks5Fixture } from './socks5-fixture.test-helpers.js'
import { connectThroughProxyByName, UpstreamFailure } from '../proxy-upstream.js'
import type { ProxyEntry, ProxySignIn, UpstreamEffect } from '../proxy-upstream.js'
import { basicProxy, closeAll, closedPort, closeLater, keep, readBytes, startConnectProxy, startEcho, startSocks4aProxy } from './proxy-upstream-fixtures.test-helpers.js'

afterEach(closeAll)

const signal = (): AbortSignal => new AbortController().signal
const NAME = 'shop.example'

async function failure (attempt: Promise<unknown>): Promise<UpstreamFailure> {
  const error = await attempt.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(UpstreamFailure)
  return error as UpstreamFailure
}

function expectFailure (error: UpstreamFailure, effect: UpstreamEffect, word: UpstreamFailure['word']): void {
  expect({ effect: error.effect, word: error.word }).toEqual({ effect, word })
}

async function through (proxy: ProxyEntry, host = NAME, port = 443): ReturnType<typeof connectThroughProxyByName> {
  return keep(await connectThroughProxyByName(proxy, host, port, signal()))
}

async function echoes (socket: Awaited<ReturnType<typeof through>>, text = 'hello'): Promise<void> {
  socket.write(text)
  expect(await readBytes(socket, text.length)).toBe(text)
}

describe('through an HTTP proxy', () => {
  it('asks for a tunnel to the name and the port, and the stream carries what the site says', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { [`${NAME}:443`]: echo.port } })
    await echoes(await through({ scheme: 'http', host: '127.0.0.1', port: proxy.port }))
    expect(proxy.seen).toHaveLength(1)
    expect(proxy.seen[0]?.requestLine).toBe(`CONNECT ${NAME}:443 HTTP/1.1`)
    expect(proxy.seen[0]?.headers.host).toBe(`${NAME}:443`)
    expect(Object.keys(proxy.seen[0]?.headers ?? {})).toEqual(['host'])
  })

  it('keeps the first bytes a server speaks first with, in front of the stream', async () => {
    const echo = await startEcho('welcome')
    const proxy = await startConnectProxy({ byName: true, targets: { [`${NAME}:80`]: echo.port }, firstBytes: 'early' })
    const socket = await through({ scheme: 'http', host: '127.0.0.1', port: proxy.port }, NAME, 80)
    expect(await readBytes(socket, 12)).toBe('earlywelcome')
  })

  it('reads a refusal of the proxy as it reads one for an address: 403 and 407 end the attempt, a bad gateway says the name was not reached', async () => {
    const refused = await startConnectProxy({ byName: true, status: 403 })
    expectFailure(await failure(connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: refused.port }, NAME, 443, signal())), 'final', 'refused')
    const signIn = await startConnectProxy({ byName: true, status: 407 })
    expectFailure(await failure(connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: signIn.port }, NAME, 443, signal())), 'final', 'sign-in')
    const unreachable = await startConnectProxy({ byName: true, targets: {} })
    expectFailure(await failure(connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: unreachable.port }, NAME, 443, signal())), 'address', 'unreachable')
  })

  it('says whether a 407 for a name names a scheme only a connection can answer', async () => {
    const connectionBased = await startConnectProxy({ byName: true, status: 407, challenges: ['Negotiate'] })
    expect((await failure(connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: connectionBased.port }, NAME, 443, signal()))).connectionBased).toBe(true)
    const basic = await startConnectProxy({ byName: true, status: 407, challenges: ['Basic realm="corp"'] })
    expect((await failure(connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: basic.port }, NAME, 443, signal()))).connectionBased).toBe(false)
  })

  it('says the proxy is down when nothing listens at its address', async () => {
    expectFailure(await failure(connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: await closedPort() }, NAME, 443, signal())), 'proxy', 'unreachable')
  })

  it('sends an IP literal as an address, with no name in the request', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { '8.8.8.8:443': echo.port } })
    await echoes(await through({ scheme: 'http', host: '127.0.0.1', port: proxy.port }, '8.8.8.8'))
    expect(proxy.seen[0]?.requestLine).toBe('CONNECT 8.8.8.8:443 HTTP/1.1')
  })
})

describe('through a SOCKS5 proxy', () => {
  it('sends the name as a domain-name address, which only the proxy resolves', async () => {
    const echo = await startEcho()
    const socks = await startSocks5Fixture({ names: { [`${NAME}:443`]: { host: '127.0.0.1', port: echo.port } }, refuseUnmapped: true })
    closeLater(socks.close)
    await echoes(await through({ scheme: 'socks5', host: '127.0.0.1', port: socks.port }))
    expect(socks.requests).toHaveLength(1)
    expect(socks.requests[0]).toMatchObject({ command: 'connect', destination: NAME, port: 443, addressType: 'domain' })
  })

  it('reads a refusal of the proxy as the proxy\'s word for it', async () => {
    const socks = await startSocks5Fixture({ names: {}, refuseUnmapped: true })
    closeLater(socks.close)
    expectFailure(await failure(connectThroughProxyByName({ scheme: 'socks5', host: '127.0.0.1', port: socks.port }, NAME, 443, signal())), 'address', 'unreachable')
  })
})

describe('through a SOCKS4 proxy', () => {
  it('uses SOCKS4a: the address field says a name follows, and the name is the one asked for', async () => {
    const echo = await startEcho()
    const proxy = await startSocks4aProxy({ targets: { [`${NAME}:443`]: echo.port } })
    await echoes(await through({ scheme: 'socks4', host: '127.0.0.1', port: proxy.port }))
    expect(proxy.seen).toHaveLength(1)
    expect(proxy.seen[0]).toMatchObject({ command: 1, port: 443, host: NAME })
    expect(proxy.seen[0]?.address).toMatch(/^0\.0\.0\.[1-9]\d*$/)
  })

  it('still sends an IPv4 literal as an address', async () => {
    const echo = await startEcho()
    const proxy = await startSocks4aProxy({ targets: { '8.8.8.8:443': echo.port } })
    await echoes(await through({ scheme: 'socks4', host: '127.0.0.1', port: proxy.port }, '8.8.8.8'))
    expect(proxy.seen[0]).toMatchObject({ address: '8.8.8.8' })
    expect(proxy.seen[0]?.host).toBeUndefined()
  })

  it('reads a refused request as a refusal', async () => {
    const proxy = await startSocks4aProxy({ reply: 91 })
    const error = await failure(connectThroughProxyByName({ scheme: 'socks4', host: '127.0.0.1', port: proxy.port }, NAME, 443, signal()))
    expect(error.effect).not.toBe('proxy')
  })
})

describe('a name that is not made of the characters a host name has', () => {
  const written = ['shop.example\r\nX-Injected: yes', 'shop example', 'shop.example:443', 'shop.example/path', 'shop.example\0', '', '.', '-shop.example', 'a'.repeat(254), 'shöp.example', 'shop.example\n']

  it.each(written)('is refused before any proxy is dialled: %j', async (host) => {
    const proxy = await startConnectProxy({ byName: true, targets: {} })
    const socks4 = await startSocks4aProxy({})
    for (const [scheme, port] of [['http', proxy.port], ['socks4', socks4.port]] as const) {
      expectFailure(await failure(connectThroughProxyByName({ scheme, host: '127.0.0.1', port }, host, 443, signal())), 'final', 'refused')
    }
    expect(proxy.seen).toEqual([])
    expect(socks4.seen).toEqual([])
  })

  it('is refused for SOCKS5 as well', async () => {
    const socks = await startSocks5Fixture({})
    closeLater(socks.close)
    expectFailure(await failure(connectThroughProxyByName({ scheme: 'socks5', host: '127.0.0.1', port: socks.port }, 'shop.example\r\nX: y', 443, signal())), 'final', 'refused')
    expect(socks.requests).toEqual([])
  })

  it('may use the longest name DNS allows, and underscores, which service names carry', async () => {
    const echo = await startEcho()
    const longest = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`
    expect(longest).toHaveLength(253)
    const proxy = await startConnectProxy({ byName: true, targets: { [`${longest}:443`]: echo.port, '_dmarc.shop.example:443': echo.port } })
    await echoes(await through({ scheme: 'http', host: '127.0.0.1', port: proxy.port }, longest))
    await echoes(await through({ scheme: 'http', host: '127.0.0.1', port: proxy.port }, '_dmarc.shop.example'))
  })
})

describe('an abandoned connection', () => {
  it('stops at once and leaves nothing open', async () => {
    const proxy = await startConnectProxy({ byName: true, silent: true })
    const abandoned = new AbortController()
    const attempt = connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: proxy.port }, NAME, 443, abandoned.signal)
    setTimeout(() => { abandoned.abort() }, 20)
    const error = await attempt.then(() => undefined, (caught: unknown) => caught)
    expect((error as Error).name).toBe('AbortError')
  })
})

describe('a proxy that asks for a sign-in on the way to a name', () => {
  const signIn = (answer: string | undefined): ProxySignIn => ({ ahead: () => undefined, asked: async () => answer === undefined ? undefined : { value: answer }, taken: () => {}, over: () => {} })

  it('is signed in to, as on the way to an address', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { [`${NAME}:443`]: echo.port }, wants: basicProxy('ann', 'right') })
    const socket = keep(await connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: proxy.port }, NAME, 443, signal(), { signIn: signIn(`Basic ${Buffer.from('ann:right').toString('base64')}`) }))
    socket.write('hello')
    expect(await readBytes(socket, 5)).toBe('hello')
  })

  it('still says whether only a connection can answer the challenge when nobody signs in', async () => {
    const proxy = await startConnectProxy({ byName: true, wants: () => ['Negotiate'] })
    const failed = await failure(connectThroughProxyByName({ scheme: 'http', host: '127.0.0.1', port: proxy.port }, NAME, 443, signal(), { signIn: signIn(undefined) }))
    expect(failed).toMatchObject({ effect: 'final', word: 'sign-in', connectionBased: true })
  })
})
