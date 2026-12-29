// The fetch through a tunnel profile's front, during the TLS handshake with the site behind it.

import { createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { generateTlsFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import type { TlsFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import { answeringPeer, mutePeer, openTo } from '../../../broker/route/tests/handshake-peers.test-helpers.js'
import type { Peer } from '../../../broker/route/tests/handshake-peers.test-helpers.js'
import type { WebFetch } from '../egress.js'
import { createRoutedFetch } from '../routed-fetch.js'
import type { RoutedFetchOptions } from '../routed-fetch.js'

vi.mock('node:tls', async (original) => {
  const { heldAfterConnect } = await import('../../../broker/route/tests/handshake-peers.test-helpers.js')
  return heldAfterConnect(await original())
})

const open = new Set<Socket>()
const fronts: Server[] = []
let connects = 0

/** A front whose tunnel ends at `port` of this computer, whatever is asked for. */
async function frontTo (port: number | (() => number)): Promise<number> {
  const server = createServer((socket) => {
    connects++
    open.add(socket)
    socket.on('error', () => {})
    socket.once('data', () => {
      void openTo(typeof port === 'number' ? port : port()).then((onward) => {
        open.add(onward)
        onward.on('error', () => { socket.destroy() }).on('close', () => { socket.destroy() })
        socket.on('close', () => { onward.destroy() })
        socket.write('HTTP/1.1 200 Connection established\r\n\r\n')
        socket.pipe(onward)
        onward.pipe(socket)
      })
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  fronts.push(server)
  return (server.address() as AddressInfo).port
}

describe('a routed fetch, during the handshake', () => {
  let fixture: TlsFixture
  let peer: Peer
  beforeAll(async () => {
    fixture = generateTlsFixture()
    peer = await answeringPeer(fixture)
  })
  afterEach(async () => {
    for (const socket of open) socket.destroy()
    open.clear()
    connects = 0
    await Promise.all(fronts.splice(0).map(async (server) => { await new Promise((resolve) => { server.close(resolve) }) }))
  })
  afterAll(async () => { await peer.close() })

  const fetchBy = async (port: number | (() => number), more: Partial<RoutedFetchOptions> = {}): Promise<WebFetch> => {
    const front = await frontTo(port)
    return createRoutedFetch({ front: () => ({ port: front, username: 'u', password: 'p' }), ca: fixture.caCert, ...more })
  }

  it('says of a certificate, or of a connection that ends, what the handshake said', async () => {
    await expect((await fetchBy(peer.port))('https://other.test/', undefined)).rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
    const closing = await mutePeer('end')
    await expect((await fetchBy(closing.port))('https://localhost/', undefined))
      .rejects.toMatchObject({ code: 'ECONNRESET', message: 'Client network socket disconnected before secure TLS connection was established' })
    await closing.close()
  })

  it('is cut after the idle time when the far end says nothing', async () => {
    const silent = await mutePeer('nothing')
    await expect((await fetchBy(silent.port, { idleTimeoutMs: 150 }))('https://localhost/', undefined)).rejects.toThrow('routed fetch to localhost carried no bytes for 150 ms')
    await vi.waitFor(() => { expect(silent.held()).toBe(0) })
    await silent.close()
  }, 3_000)

  it('ends at once when the caller gives up, leaving no connection and room for the next request', async () => {
    const silent = await mutePeer('nothing')
    let port = silent.port
    const fetch = await fetchBy(() => port, { maxSockets: 1 })
    const given = new AbortController()
    const answer = fetch('https://localhost/', { signal: given.signal })
    setTimeout(() => { port = peer.port; given.abort() }, 100)
    await expect(answer).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' })
    expect(await (await fetch('https://localhost/', undefined)).text()).toBe('answered')
    await vi.waitFor(() => { expect(silent.held()).toBe(0) })
    await silent.close()
  }, 3_000)

  it('keeps its stream for the next request, which a signal of the one before does not touch', async () => {
    const fetch = await fetchBy(peer.port)
    const first = new AbortController()
    expect(await (await fetch('https://localhost/', { signal: first.signal })).text()).toBe('answered')
    first.abort()
    expect(await (await fetch('https://localhost/', { method: 'POST', body: 'again' })).text()).toBe('again')
    expect(connects).toBe(1)
  })

  it('is not ended by the signal of the request that had its place before it', async () => {
    const silent = await mutePeer('nothing')
    let port = peer.port
    const fetch = await fetchBy(() => port, { maxSockets: 1, idleTimeoutMs: 400 })
    const first = new AbortController()
    const answered = fetch('https://localhost/last', { signal: first.signal })
    const second = fetch('https://localhost/', undefined)
    expect(await (await answered).text()).toBe('answered')
    port = silent.port
    setTimeout(() => { first.abort() }, 150)
    await expect(second).rejects.toThrow('routed fetch to localhost carried no bytes for 400 ms')
    await silent.close()
  }, 3_000)
})

describe('a routed fetch from a site that answers before the next tick', () => {
  it('is answered every time', async () => {
    const fixture = generateTlsFixture()
    const peer = await answeringPeer(fixture)
    // The front is a thread of its own as well: one on this thread would be held with it.
    const { Worker } = await import('node:worker_threads')
    const front = new Worker(`
      const net = require('node:net'); const { parentPort, workerData } = require('node:worker_threads')
      const server = net.createServer((socket) => { socket.on('error', () => {}); socket.once('data', () => {
        const onward = net.connect(workerData, '127.0.0.1', () => { socket.write('HTTP/1.1 200 Connection established\\r\\n\\r\\n'); socket.pipe(onward); onward.pipe(socket) })
        onward.on('error', () => { socket.destroy() })
      }) })
      server.listen(0, '127.0.0.1', () => { parentPort.postMessage(server.address().port) })
    `, { eval: true, workerData: peer.port })
    const port = await new Promise<number>((resolve) => { front.once('message', resolve) })
    for (let n = 0; n < 10; n++) {
      const fetch = createRoutedFetch({ front: () => ({ port, username: 'u', password: 'p' }), ca: fixture.caCert })
      expect(await (await fetch('https://localhost/', undefined)).text()).toBe('answered')
    }
    await front.terminate()
    await peer.close()
  })
})
