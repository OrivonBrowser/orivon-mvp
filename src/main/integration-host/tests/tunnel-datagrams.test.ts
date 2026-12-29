import { describe, expect, it, vi } from 'vitest'
import { createTunnelBridge } from '../tunnel-bridge.js'
import { packDatagrams } from '../../../shared/datagram-batch.js'
import { settle, tunnelRig } from './tunnel-fakes.js'

const ISOLATION = '0123456789abcdef0123456789abcdef'

function rigWith (datagrams = true) {
  const rig = tunnelRig()
  const bridge = createTunnelBridge({ principal: 'integration:https://tunnel.example#relay', ...rig.deps })
  bridge.receive({ type: 'ready', provides: [], tunnel: true, ...(datagrams ? { datagrams: true } : {}) })
  return { ...rig, bridge }
}

/** Opens one channel the way the preload answers it, and records what the document receives on its port. */
async function open (rig: ReturnType<typeof rigWith>) {
  const pending = rig.bridge.openDatagrams(ISOLATION, new AbortController().signal)
  await settle()
  const message = rig.sent.at(-1)
  if (message?.type !== 'tunnel-open') throw new Error('no tunnel-open was sent')
  const ports = rig.delivered.get(message.id)!
  const received: unknown[] = []
  ports.host.onMessage((frame) => { received.push(frame) })
  rig.bridge.receive({ type: 'tunnel-opened', id: message.id, ok: true })
  return { channel: await pending, message, ports, received, handleId: String(message.id) }
}

describe('a datagram channel through a tunnel', () => {
  it('is asked for by kind and isolation token alone', async () => {
    const rig = rigWith()
    const { message } = await open(rig)
    expect(message).toEqual({ type: 'tunnel-open', id: 1, kind: 'udp', isolation: ISOLATION })
  })

  it('is refused, and nothing is asked, for a document that gave no opener of datagram channels', async () => {
    const rig = rigWith(false)
    await expect(rig.bridge.openDatagrams(ISOLATION, new AbortController().signal)).rejects.toMatchObject({ code: 'denied' })
    expect(rig.sent).toEqual([])
  })

  it('carries a datagram to the document and its answer back, each with its far end', async () => {
    const rig = rigWith()
    const { channel, ports, received, handleId } = await open(rig)
    await channel.sendTo('dns.example', 53, new Uint8Array([1, 2]))
    // The relay sends what one turn of the loop brought at the end of that turn.
    await vi.waitFor(() => {
      expect(received).toEqual([{ kind: 'datagram', handleId, data: new Uint8Array([1, 2]), address: 'dns.example', port: 53, family: 'IPv4', dropped: 0 }])
    })
    ports.postFromHost({ kind: 'send', handleId, data: new Uint8Array([3]), address: 'dns.example', port: 53 })
    await expect(channel.recv(1_000)).resolves.toEqual({ data: new Uint8Array([3]), host: 'dns.example', port: 53 })
  })

  it('takes the datagrams a document sends as one batch, each with its far end and bytes of its own', async () => {
    const rig = rigWith()
    const { channel, ports, handleId } = await open(rig)
    ports.postFromHost({
      kind: 'send-many', handleId, ...packDatagrams([
        { data: new Uint8Array([1, 2]), address: 'dns.example', port: 53 }, { data: new Uint8Array([3]), address: '2001:db8::1', port: 7 }
      ])
    })
    const first = await channel.recv(1_000)
    expect(first).toEqual({ data: new Uint8Array([1, 2]), host: 'dns.example', port: 53 })
    expect(first.data.buffer.byteLength).toBe(2)
    await expect(channel.recv(1_000)).resolves.toEqual({ data: new Uint8Array([3]), host: '2001:db8::1', port: 7 })
  })

  it('ends at a batch that is not whole', async () => {
    const rig = rigWith()
    const { channel, ports, handleId } = await open(rig)
    ports.postFromHost({ kind: 'send-many', handleId, data: new Uint8Array([0, 9, 0, 53, 0, 0, 1]), peers: ['dns.example'] })
    await expect(channel.recv(1_000)).rejects.toThrow('closed')
  })

  it('ends at a frame a datagram channel may not send', async () => {
    const rig = rigWith()
    const { channel, ports, handleId } = await open(rig)
    ports.postFromHost({ kind: 'write', handleId, chunk: new Uint8Array(1) })
    await settle()
    expect(ports.closedByMain()).toBe(true)
    expect(rig.bridge.size()).toBe(0)
    await expect(channel.recv(10)).rejects.toThrow('closed')
  })

  it('refuses a datagram with no far end without ending the channel', async () => {
    const rig = rigWith()
    const { ports, received, handleId } = await open(rig)
    ports.postFromHost({ kind: 'send', handleId, data: new Uint8Array(1), address: '', port: 53 })
    await settle()
    expect(received).toEqual([{ kind: 'send-failed', handleId, code: 'invalid', dropped: 1, address: '', port: 53 }])
    expect(ports.closedByMain()).toBe(false)
  })

  it('ends with the host', async () => {
    const rig = rigWith()
    const { channel } = await open(rig)
    rig.bridge.close()
    await expect(channel.recv(10)).rejects.toThrow('closed')
  })
})
