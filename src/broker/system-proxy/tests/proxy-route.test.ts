// A connection of an integration while the system has a proxy: it goes the way the system names, against real proxies on
// loopback, and nothing goes another way when that one fails.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeAll, closedPort, closeLater, startConnectProxy, startEcho } from '../../route/tests/proxy-upstream-fixtures.test-helpers.js'
import type { ConnectProxy, ConnectProxyOptions } from '../../route/tests/proxy-upstream-fixtures.test-helpers.js'
import { startSocks5Fixture } from '../../route/tests/socks5-fixture.test-helpers.js'
import { okSocket } from '../../tests/index.test-helpers.js'
import { PORT_REST_MS, REFUSALS_BEFORE_REST } from '../proxy-route.js'
import type { SystemWay } from '../way.js'
import { NODE, OTHER, PEER, echoes, ended, failure, http, via, world } from './integration-ways.test-helpers.js'

afterEach(async () => { vi.restoreAllMocks(); await closeAll() })

async function proxyTo (targets: Record<string, number>, options: ConnectProxyOptions = {}): Promise<ConnectProxy> {
  return await startConnectProxy({ targets, ...options })
}

describe('a connection of an integration behind a proxy', () => {
  it('goes through the proxy the system names, by the address that was dialled', async () => {
    const echo = await startEcho()
    const proxy = await proxyTo({ [`${PEER}:4001`]: echo.port })
    const w = await world(via(http(proxy.port)))
    const socket = await w.broker.net.connect(NODE, { host: PEER, port: 4001 })
    await echoes(socket)
    expect(socket).toMatchObject({ remoteAddress: PEER, remotePort: 4001, localAddress: '', localPort: 0 })
    expect(w.asked).toEqual([`${PEER}:4001`])
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${PEER}:4001 HTTP/1.1`])
    await socket.close()
  })

  it('goes to the next proxy of the list when the first cannot be reached, and to no other when one answered no', async () => {
    const echo = await startEcho()
    const second = await proxyTo({ [`${PEER}:4001`]: echo.port })
    const w = await world(via(http(await closedPort()), http(second.port)))
    await echoes(await w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    const refusing = await proxyTo({}, { status: 403 })
    const m = await world(via(http(refusing.port), http(second.port)))
    await failure(m.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    expect(second.seen).toHaveLength(1)
  })

  it('is refused at once when the proxy refuses it, as a refused connection is', async () => {
    const proxy = await proxyTo({}, { status: 403 })
    const w = await world(via(http(proxy.port)))
    const began = Date.now()
    expect(await failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))).toMatchObject({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
    expect(Date.now() - began).toBeLessThan(2_000)
  })

  it('is not made when the system gives no way, and nothing is dialled in its place', async () => {
    const dial = vi.fn(async () => okSocket())
    const w = await world({ kind: 'refused' }, { deps: { dial } })
    expect((await failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))).code).toBe('unreachable')
    expect((await failure(w.broker.net.connectSecure(NODE, { host: PEER, port: 443 }))).code).toBe('unreachable')
    expect(dial).not.toHaveBeenCalled()
  })

  it('signs in to a proxy that keeps connections apart with one name for each integration', async () => {
    const echo = await startEcho()
    const socks = await startSocks5Fixture({ preferAuth: true, names: { [`${PEER}:4001`]: { host: '127.0.0.1', port: echo.port }, [`${PEER}:4002`]: { host: '127.0.0.1', port: echo.port } } })
    closeLater(socks.close)
    const way = via({ scheme: 'socks5', host: socks.host, port: socks.port })
    const isolated = await world({ ...way, isolate: true } as SystemWay)
    await echoes(await isolated.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    await echoes(await isolated.broker.net.connect(NODE, { host: PEER, port: 4002 }))
    await echoes(await isolated.broker.net.connect(OTHER, { host: PEER, port: 4001 }))
    await echoes(await (await world(way)).broker.net.connect(NODE, { host: PEER, port: 4001 }))
    const [first, second, other, plain] = socks.requests
    expect(first?.userId).toMatch(/^[0-9a-f]{32}$/)
    expect(second?.userId).toBe(first?.userId)
    expect(other?.userId).toMatch(/^[0-9a-f]{32}$/)
    expect(other?.userId).not.toBe(first?.userId)
    expect(plain?.userId).toBeUndefined()
  })
})

describe('a proxy that refuses a port', () => {
  it('is left alone about it for a while after a few refusals in a row, for that integration alone, and asked again after that', async () => {
    let now = 1_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const proxy = await proxyTo({}, { status: 403 })
    const w = await world(via(http(proxy.port)))
    for (let times = 0; times < REFUSALS_BEFORE_REST + 3; times += 1) await failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST)
    expect(w.lines).toEqual([expect.stringContaining('port 4001')])
    await failure(w.broker.net.connect(NODE, { host: PEER, port: 4002 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 1)
    // One integration cannot rest a port for another.
    await failure(w.broker.net.connect(OTHER, { host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 2)
    now += PORT_REST_MS + 1
    await failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 3)
  })

  it('says nothing about an address the system sends outside it', async () => {
    const proxy = await proxyTo({}, { status: 403 })
    const w = await world((host) => host === PEER ? via(http(proxy.port)) : { kind: 'refused' })
    for (let times = 0; times < REFUSALS_BEFORE_REST; times += 1) await failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    await failure(w.broker.net.connect(NODE, { host: '8.8.4.4', port: 4001 }))
    expect(w.asked.at(-1)).toBe('8.8.4.4:4001')
  })

  it('is asked every time about port 443, which it refuses for one address and not for another', async () => {
    const proxy = await proxyTo({}, { status: 403 })
    const w = await world(via(http(proxy.port)))
    for (let times = 0; times < REFUSALS_BEFORE_REST + 2; times += 1) await failure(w.broker.net.connect(NODE, { host: PEER, port: 443 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 2)
  })

  it('is not one that could not reach the address', async () => {
    const proxy = await proxyTo({}, { status: 502 })
    const w = await world(via(http(proxy.port)))
    for (let times = 0; times < REFUSALS_BEFORE_REST + 2; times += 1) await failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 2)
  })
})

describe('a proxy that moved', () => {
  it('ends every connection opened under the old answer, and the next is asked about again', async () => {
    const echo = await startEcho()
    const proxy = await proxyTo({ [`${PEER}:4001`]: echo.port })
    const w = await world(via(http(proxy.port)))
    const socket = await w.broker.net.connect(NODE, { host: PEER, port: 4001 })
    w.moved()
    expect(await ended(socket)).toBe(true)
    await expect(socket.closed).rejects.toBeDefined()
    await echoes(await w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(2)
    expect(w.asked).toHaveLength(2)
  })

  it('ends each of them, one that has just been closed among them', async () => {
    const echo = await startEcho()
    const proxy = await proxyTo({ [`${PEER}:4001`]: echo.port, [`${PEER}:4002`]: echo.port })
    const w = await world(via(http(proxy.port)))
    const closing = await w.broker.net.connect(NODE, { host: PEER, port: 4001 })
    const open = await w.broker.net.connect(NODE, { host: PEER, port: 4002 })
    void closing.close()
    w.moved()
    expect(await ended(open)).toBe(true)
  })

  it('ends a connection that was being opened when it moved, and never follows the old answer', async () => {
    const echo = await startEcho()
    const proxy = await proxyTo({ [`${PEER}:4001`]: echo.port })
    let answer: (way: SystemWay) => void = () => {}
    const w = await world(async () => await new Promise<SystemWay>((resolve) => { answer = resolve }))
    const opening = failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    await vi.waitFor(() => { expect(w.asked).toHaveLength(1) })
    w.moved()
    answer(via(http(proxy.port)))
    expect((await opening).code).toBe('unreachable')
    expect(proxy.seen).toEqual([])
  })

  it('ends one the system had sent outside any proxy, and one that was still being dialled then', async () => {
    const destroy = vi.fn()
    let finish: () => void = () => {}
    let dials = 0
    const dial = async (): Promise<ReturnType<typeof okSocket>> => {
      dials += 1
      if (dials > 1) await new Promise<void>((resolve) => { finish = resolve })
      return okSocket({ destroy })
    }
    const w = await world({ kind: 'direct' }, { deps: { dial } })
    const socket = await w.broker.net.connect(NODE, { host: PEER, port: 4001 })
    const opening = failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    await vi.waitFor(() => { expect(dials).toBe(2) })
    w.moved()
    await expect(socket.closed).rejects.toBeDefined()
    finish()
    expect((await opening).code).toBe('unreachable')
    expect(destroy).toHaveBeenCalledTimes(2)
  })
})
