// A CONNECT to a proxy that asks for a sign-in: what is sent, to whom, and what is never sent past the proxy.

import { createServer } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { connectDirect, connectThroughProxy, UpstreamFailure } from '../proxy-upstream.js'
import type { ProxyEntry, ProxySignIn } from '../proxy-upstream.js'
import { basicProxy, closeAll, keep, listening, readBytes, startConnectProxy, startEcho } from './proxy-upstream-fixtures.test-helpers.js'

afterEach(closeAll)

const ADDRESS = '203.0.113.7'
const TARGET = `${ADDRESS}:443`
const basic = (username: string, password: string): string => `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`

/** Signs in with each of `answers` in turn, and records what it was asked and told. */
function signIn (answers: Array<string | 'refused' | undefined>, ahead?: string): ProxySignIn & { readonly asked: ProxySignIn['asked'], readonly log: string[] } {
  const log: string[] = []
  return {
    log,
    ahead: () => ahead === undefined ? undefined : { value: ahead },
    asked: async (proxy, authority, challenges, sent) => {
      log.push(`asked ${String(proxy.port)} ${authority} [${challenges.join(' | ')}] after ${sent?.value ?? 'nothing'}`)
      const next = answers.shift()
      return next === undefined || next === 'refused' ? next : { value: next }
    },
    taken: (_proxy, sent) => { log.push(`taken ${sent.value}`) },
    over: (sent) => { log.push(`over ${sent.value}`) }
  }
}

async function open (port: number, options: Parameters<typeof connectThroughProxy>[4], signal = new AbortController().signal): ReturnType<typeof connectThroughProxy> {
  const proxy: ProxyEntry = { scheme: 'http', host: '127.0.0.1', port }
  return keep(await connectThroughProxy(proxy, ADDRESS, 443, signal, options))
}

describe('a proxy that asks for a sign-in', () => {
  it('is answered on a new connection, and the tunnel carries nothing of it', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [TARGET]: echo.port }, wants: basicProxy('ann', 'right') })
    const by = signIn([basic('ann', 'right')])
    const socket = await open(proxy.port, { signIn: by })
    socket.write('hello')
    expect(await readBytes(socket, 5)).toBe('hello')
    expect(by.log).toEqual([`asked ${String(proxy.port)} ${TARGET} [Basic realm="corp"] after nothing`, `taken ${basic('ann', 'right')}`])
    expect(proxy.seen.map(({ headers }) => headers['proxy-authorization'])).toEqual([undefined, basic('ann', 'right')])
    expect(proxy.tunnelled).toEqual(['hello'])
  })

  it('is signed in to ahead of its asking once it was before', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [TARGET]: echo.port }, wants: basicProxy('ann', 'right') })
    await open(proxy.port, { signIn: signIn([], basic('ann', 'right')) })
    expect(proxy.seen).toHaveLength(1)
  })

  it('is asked again with each new answer, and not for ever', async () => {
    const proxy = await startConnectProxy({ wants: basicProxy('ann', 'right') })
    const by = signIn(Array.from({ length: 20 }, () => basic('ann', 'wrong')))
    await expect(open(proxy.port, { signIn: by })).rejects.toMatchObject({ effect: 'final', word: 'refused' })
    expect(proxy.seen.length).toBeLessThanOrEqual(5)
  })

  it('ends the connection, as a sign-in or as a refusal, when there is nothing to give it', async () => {
    const proxy = await startConnectProxy({ wants: basicProxy('ann', 'right') })
    await expect(open(proxy.port, {})).rejects.toMatchObject({ effect: 'final', word: 'sign-in' })
    await expect(open(proxy.port, { signIn: signIn([undefined]) })).rejects.toMatchObject({ effect: 'final', word: 'sign-in' })
    await expect(open(proxy.port, { signIn: signIn(['refused']) })).rejects.toMatchObject({ effect: 'final', word: 'refused' })
  })

  it('has taken an answer it then refuses the connection for, and says when a connection ended with no word on one', async () => {
    const good = basicProxy('ann', 'right')
    const refusing = await startConnectProxy({ wants: good, status: 403 })
    const by = signIn([basic('ann', 'right')])
    await expect(open(refusing.port, { signIn: by })).rejects.toMatchObject({ word: 'refused' })
    expect(by.log.slice(1)).toEqual([`taken ${basic('ann', 'right')}`, `over ${basic('ann', 'right')}`])
    const silent = await startConnectProxy({ silent: true })
    const waits = signIn([], basic('ann', 'right'))
    await expect(open(silent.port, { signIn: waits, timeoutMs: 50 })).rejects.toMatchObject({ word: 'unreachable' })
    expect(waits.log).toEqual([`over ${basic('ann', 'right')}`])
  })

  it('gives way to the caller that leaves while a person is answering', async () => {
    const proxy = await startConnectProxy({ wants: basicProxy('ann', 'right') })
    const leaving = new AbortController()
    const by: ProxySignIn = { ahead: () => undefined, taken: () => {}, over: () => {}, asked: async (_proxy, _authority, _challenges, _sent, signal) => await new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(Object.assign(new Error('left'), { name: 'AbortError' })) }) }) }
    const opening = open(proxy.port, { signIn: by }, leaving.signal)
    setTimeout(() => { leaving.abort() }, 20)
    await expect(opening).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('what is never signed in to', () => {
  it('a server behind the proxy that answers 407 itself: those are bytes of the tunnel', async () => {
    const speaks = await startEcho('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="corp"\r\n\r\n')
    const proxy = await startConnectProxy({ targets: { [TARGET]: speaks.port } })
    const by = signIn([basic('ann', 'right')])
    const socket = await open(proxy.port, { signIn: by })
    expect(await readBytes(socket, 12)).toMatch(/^HTTP\/1\.1 407/)
    expect(by.log).toEqual([])
    expect(proxy.tunnelled).toEqual([])
  })

  it('an address the system sends outside any proxy', async () => {
    const speaks = await startEcho('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
    const socket = keep(await connectDirect('127.0.0.1', speaks.port, new AbortController().signal, { signIn: signIn([basic('ann', 'right')], basic('ann', 'right')) }))
    expect(await readBytes(socket, 12)).toMatch(/^HTTP\/1\.1 407/)
  })

  it('a SOCKS proxy: what a person types for a proxy is for one that asks by HTTP', async () => {
    const by = signIn([basic('ann', 'right')], basic('ann', 'right'))
    const got: Buffer[] = []
    const port = await listening(createServer((socket) => { socket.on('data', (chunk) => { got.push(chunk); socket.end(Buffer.from([5, 0xff])) }) }))
    await expect(connectThroughProxy({ scheme: 'socks5', host: '127.0.0.1', port }, ADDRESS, 443, new AbortController().signal, { signIn: by })).rejects.toBeInstanceOf(UpstreamFailure)
    expect(by.log).toEqual([])
    expect(Buffer.concat(got)).toEqual(Buffer.from([5, 1, 0]))
  })
})
