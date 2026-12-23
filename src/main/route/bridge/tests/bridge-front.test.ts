// The bridge with real sockets: a fake verifier listener, a fake proxy the system names, and a resolver that gives what the test says. A name on the
// integration path never reaches the computer's proxy or DNS; any other host reaches the proxy as `CONNECT name:port`, or an address straight, and a
// proxy that answers 407 switches the sessions back once.

import dns from 'node:dns'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeAll, startConnectProxy, startEcho } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { closeFronts, connectThrough, echoed, rig } from './bridge-rig.test-helpers.js'

afterEach(async () => {
  vi.restoreAllMocks()
  await closeFronts()
  await closeAll()
})

const watchDns = () => vi.spyOn(dns, 'lookup')

describe('the bridge\'s listener', () => {
  it('answers 407 to a caller without its secret before it asks anyone anything, and answers the challenge of its own port alone', async () => {
    const { front, systemAsked, chainAsked } = await rig({ answer: 'DIRECT' })
    expect((await connectThrough(front, 'shop.example:443', null)).status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect((await connectThrough(front, 'shop.example:443', 'not the secret')).status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect(systemAsked).toEqual([])
    expect(chainAsked).toEqual([])
    expect(front.credentials({ isProxy: true, host: '127.0.0.1', port: front.port })).toEqual({ username: front.username, password: front.secret })
    expect(front.credentials({ isProxy: true, host: '127.0.0.1', port: front.port + 1 })).toBeUndefined()
    expect(front.credentials({ isProxy: false, host: '127.0.0.1', port: front.port })).toBeUndefined()
  })
})

describe('a host on the integration path', () => {
  it('is spliced to the verifier\'s listener, and neither the computer\'s proxy, its resolver nor DNS is asked', async () => {
    const verifier = await startEcho()
    const proxy = await startConnectProxy({ byName: true })
    const spy = watchDns()
    const { front, systemAsked, directAsked, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}`, verifier: verifier.port })
    const { status, socket } = await connectThrough(front, 'shop.orv:443')
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(proxy.seen).toEqual([])
    expect(systemAsked).toEqual([])
    expect(directAsked).toEqual([])
    expect(spy.mock.calls.map(([host]) => String(host)).filter((host) => host.includes('orv'))).toEqual([])
    expect(counts.reading().integration).toMatchObject({ content: 1, refused: 0 })
    expect(counts.reading().ordinary).toEqual({ carried: 0, direct: 0 })
  })
})

describe('any other host', () => {
  it('reaches the computer\'s proxy as a name, with the system asked about the URL it would have been sent to', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { 'shop.example:443': echo.port } })
    const { front, systemAsked, directAsked, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { status, socket } = await connectThrough(front, 'shop.example:443')
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(proxy.seen.map((one) => one.requestLine)).toEqual(['CONNECT shop.example:443 HTTP/1.1'])
    expect(systemAsked).toEqual(['https://shop.example/'])
    expect(directAsked).toEqual([])
    expect(counts.reading().ordinary).toEqual({ carried: 1, direct: 0 })
  })

  it('goes straight to an address Chromium\'s resolver gave when the computer sends it direct, and counts it', async () => {
    const echo = await startEcho()
    const { front, directAsked, counts } = await rig({ answer: 'DIRECT', direct: ['127.0.0.1'] })
    // A single label is the computer's own: its loopback address is dialled, as Chromium would.
    const { status, socket } = await connectThrough(front, `intranet:${String(echo.port)}`)
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(directAsked).toEqual(['intranet'])
    expect(counts.reading().ordinary).toEqual({ carried: 1, direct: 1 })
  })

  it('connects a loopback address straight whatever the system answers, as Chromium would have, and does not ask the system about it', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true })
    const { front, systemAsked, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { status, socket } = await connectThrough(front, `127.0.0.1:${String(echo.port)}`)
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(proxy.seen).toEqual([])
    expect(systemAsked).toEqual([])
    expect(counts.reading().ordinary).toEqual({ carried: 1, direct: 1 })
  })

  it('refuses a name that is not the computer\'s own when every address it resolves to is this computer\'s, and dials nothing', async () => {
    const echo = await startEcho()
    const { front, counts } = await rig({ answer: 'DIRECT', direct: ['127.0.0.1'] })
    const { status } = await connectThrough(front, `rebind.example:${String(echo.port)}`)
    expect(status).toBe('HTTP/1.1 403 Forbidden')
    expect(echo.connections()).toBe(0)
    expect(counts.reading().refused.inside).toBe(1)
  })

  it('refuses a name under a found domain without asking the system', async () => {
    const { front, systemAsked } = await rig({ answer: 'DIRECT', found: (host) => host.endsWith('.tunnelled') })
    expect((await connectThrough(front, 'hidden.tunnelled:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect(systemAsked).toEqual([])
  })
})

describe('a proxy of the computer\'s that answers a sign-in', () => {
  it('is told once per connection that met it, and the connection is refused with the bridge\'s own words and never a 407', async () => {
    const proxy = await startConnectProxy({ byName: true, status: 407 })
    const { front, signedIn, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const first = await connectThrough(front, 'shop.example:443')
    const second = await connectThrough(front, 'other.example:443')
    expect(first.status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(second.status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(signedIn).toHaveLength(2)
    expect(counts.reading().signIns).toBe(2)
    expect(counts.reading().refused['sign-in']).toBe(2)
  })

  it('tells whether the proxy named a scheme only a connection can answer, as the proxy\'s own 407 says', async () => {
    for (const [challenges, connectionBased] of [[['Negotiate', 'NTLM'], true], [['Basic realm="corp"'], false]] as const) {
      const proxy = await startConnectProxy({ byName: true, status: 407, challenges })
      const { front, signedIn } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
      expect((await connectThrough(front, 'shop.example:443')).status).toBe('HTTP/1.1 502 Bad Gateway')
      expect(signedIn).toEqual([connectionBased])
    }
  })
})
