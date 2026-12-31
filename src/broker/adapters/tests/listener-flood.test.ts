// What a listener does when far more connections arrive than the app takes: how many it holds, what becomes of the rest,
// and that ending it, or a peer that comes and goes thousands of times, leaves nothing behind. Real sockets throughout.

import { connect as netConnect } from 'node:net'
import type { Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ListenedServer, WaitingConnections } from '../../listen-contracts.js'
import type { ListenedSecureServer } from '../../secure-listen-contracts.js'
import { LISTEN_ACCEPT_QUEUE_LIMIT } from '../accept-queue.js'
import { listenTcp } from '../node-adapters.js'
import { listenSecureTcp } from '../tls-listen-adapter.js'
import { generateTlsFixture } from './tls-adapter.test-helpers.js'
import type { TlsFixture } from './tls-adapter.test-helpers.js'

const RANGE = [{ lo: 40000, hi: 49999 }] as const
const PATIENCE = { timeout: 20_000, interval: 20 }
const never = new AbortController().signal
const peers = new Set<Socket>()
const opened: Array<ListenedServer | ListenedSecureServer> = []
let fixture: TlsFixture

beforeAll(() => { fixture = generateTlsFixture() })

afterEach(async () => {
  for (const peer of peers) peer.destroy()
  peers.clear()
  for (const listener of opened.splice(0)) await listener.destroy('closed')
})

async function plain (): Promise<ListenedServer & { waiting: WaitingConnections }> {
  const listener = await listenTcp(RANGE, never, 'local')
  opened.push(listener)
  return listener as ListenedServer & { waiting: WaitingConnections }
}

async function secure (): Promise<ListenedSecureServer & { waiting: WaitingConnections }> {
  const listener = await listenSecureTcp(RANGE, never, 'local', { cert: fixture.leafCert, key: fixture.leafKey })
  opened.push(listener)
  return listener as ListenedSecureServer & { waiting: WaitingConnections }
}

/** Keeps a client in `peers` for as long as it is open. */
function track (peer: Socket): Socket {
  peers.add(peer)
  return peer.on('error', () => {}).on('close', () => { peers.delete(peer) }).resume()
}

const dial = (port: number): Socket => track(netConnect({ host: '127.0.0.1', port }))
const dialTls = (port: number): Socket => track(tlsConnect({ host: '127.0.0.1', port, servername: 'localhost', ca: fixture.caCert }))

describe('a listener nobody reads', () => {
  it('holds as many connections as Node.js asks the system to: 511', () => {
    expect(LISTEN_ACCEPT_QUEUE_LIMIT).toBe(511)
  })

  it.each([
    ['plain', plain, dial],
    ['TLS', secure, dialTls]
  ] as const)('%s: holds its bound, resets the rest, and resets all of them when its grant is taken back', async (_name, open, connect) => {
    const listener = await open()
    for (let i = 0; i < LISTEN_ACCEPT_QUEUE_LIMIT + 30; i += 1) connect(listener.localPort)
    await vi.waitFor(() => { expect(peers.size).toBe(LISTEN_ACCEPT_QUEUE_LIMIT) }, PATIENCE)
    expect(listener.waiting.count()).toBe(LISTEN_ACCEPT_QUEUE_LIMIT)

    await listener.destroy('revoked')

    expect(listener.waiting.count()).toBe(0)
    await vi.waitFor(() => { expect(peers.size).toBe(0) }, PATIENCE)
    await expect(listener.accept()).rejects.toMatchObject({ code: 'revoked' })
  }, 60_000)

  it.each([['plain', plain], ['TLS', secure]] as const)('%s: resets an arrival its origin has no room for, though its own queue is empty', async (_name, open) => {
    const listener = await open()
    let room = false
    listener.waiting.boundBy(() => room)
    dial(listener.localPort)
    await vi.waitFor(() => { expect(peers.size).toBe(0) }, PATIENCE)

    room = true
    dial(listener.localPort)
    await vi.waitFor(() => { expect(listener.waiting.count()).toBe(1) }, PATIENCE)
    expect(peers.size).toBe(1)
  })
})

it('a peer that connects and leaves thousands of times leaves nothing in the queue, and the next one is served', async () => {
  const listener = await plain()
  for (let round = 0; round < 20; round += 1) {
    await Promise.all(Array.from({ length: 100 }, async () => {
      const peer = dial(listener.localPort)
      await new Promise<void>((resolve) => { peer.once('close', () => { resolve() }); peer.once('connect', () => { peer.resetAndDestroy() }) })
    }))
  }
  await vi.waitFor(() => { expect(listener.waiting.count()).toBe(0) }, PATIENCE)

  const last = dial(listener.localPort)
  const accepted = await listener.accept()
  await vi.waitFor(() => { expect(accepted?.remotePort).toBe(last.localPort) }, PATIENCE)
  await accepted?.destroy('closed')
}, 60_000)
