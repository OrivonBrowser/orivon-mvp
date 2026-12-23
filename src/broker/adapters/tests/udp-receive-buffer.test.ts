import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askReceiveBuffer, UDP_RECEIVE_BUFFER_BYTES } from '../udp-receive-buffer.js'
import { bindUdp } from '../udp-adapter.js'
import { createSocks5Provider } from '../../route/socks5.js'
import { startSocks5Fixture } from '../../route/tests/socks5-fixture.test-helpers.js'

const closers: Array<() => unknown> = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of closers.splice(0).reverse()) await close()
})

async function bound (): Promise<Socket> {
  const socket = createSocket('udp4')
  closers.push(() => { socket.close() })
  await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.1', resolve) })
  return socket
}

/** The buffer this system gives a socket that asks for ours: the whole of it, or the system's own limit. */
async function granted (): Promise<number> {
  const socket = await bound()
  try { socket.setRecvBufferSize(UDP_RECEIVE_BUFFER_BYTES) } catch { /* over this system's limit: it keeps its own */ }
  return socket.getRecvBufferSize()
}

/** Every socket whose buffer is set while `run` runs. */
async function socketsAsked (run: () => Promise<unknown>): Promise<readonly Socket[]> {
  const sample = await bound()
  const spy = vi.spyOn(Object.getPrototypeOf(sample) as Socket, 'setRecvBufferSize')
  await run()
  return spy.mock.contexts as Socket[]
}

describe('askReceiveBuffer', () => {
  it('gives a bound socket the buffer the system grants, more than it had', async () => {
    const socket = await bound()
    const before = socket.getRecvBufferSize()
    askReceiveBuffer(socket)
    expect(socket.getRecvBufferSize()).toBeGreaterThan(before)
    expect(socket.getRecvBufferSize()).toBe(await granted())
  })

  it('leaves the socket as it was when the system refuses the size', async () => {
    const socket = await bound()
    const before = socket.getRecvBufferSize()
    vi.spyOn(socket, 'setRecvBufferSize').mockImplementation(() => { throw new Error('ERR_SOCKET_BUFFER_SIZE') })
    expect(() => { askReceiveBuffer(socket) }).not.toThrow()
    expect(socket.getRecvBufferSize()).toBe(before)
  })
})

describe('the sockets that carry an app\'s datagrams', () => {
  it('bindUdp asks for the buffer', async () => {
    const asked = await socketsAsked(async () => {
      const socket = await bindUdp([{ lo: 42300, hi: 42320 }], new AbortController().signal, 'local')
      closers.push(async () => { await socket.destroy('closed') })
    })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.getRecvBufferSize()).toBe(await granted())
  })

  it('a SOCKS5 route\'s datagram channel asks for the buffer', async () => {
    const proxy = await startSocks5Fixture()
    closers.push(async () => { await proxy.close() })
    const asked = await socketsAsked(async () => {
      const channel = await createSocks5Provider({ host: '127.0.0.1', port: proxy.port }).udp?.(new AbortController().signal)
      closers.push(async () => { await channel?.close() })
    })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.getRecvBufferSize()).toBe(await granted())
  })
})
