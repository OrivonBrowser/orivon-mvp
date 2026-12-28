import { describe, expect, it, vi } from 'vitest'
import { bindThroughNat64, throughNat64 } from '../node-nat64.js'
import type { Bind, BoundUdpSocket, Dial, DialedSocket } from '../../broker-contracts.js'
import type { Datagram } from '../../../contracts/index.js'

const signal = new AbortController().signal
const answering = (remoteAddress: string): DialedSocket => ({ remoteAddress, localAddress: '2001:db8::2' }) as unknown as DialedSocket

describe('a node\'s dial on a network with only IPv6', () => {
  it('dials an IPv4 address inside the translator\'s prefix and reports the address asked for', async () => {
    const dial = vi.fn<Dial>(async () => answering('64:ff9b::101:101'))
    const dialed = await throughNat64(dial, async () => '64:ff9b:0:0:0:0')(['1.1.1.1', '2001:db8::9'], 53, signal)
    expect(dial).toHaveBeenCalledWith(['64:ff9b:0:0:0:0:1.1.1.1', '2001:db8::9'], 53, signal)
    expect(dialed.remoteAddress).toBe('1.1.1.1')
    expect(dialed.localAddress).toBe('0.0.0.0')
  })

  it('sends a datagram inside the prefix from an IPv6 socket, and hands back the address written', async () => {
    const sent: string[] = []
    const socket = {
      readable: new ReadableStream<Datagram>({ start: (c) => { c.enqueue({ data: new Uint8Array(1), address: '64:ff9b::909:909', port: 53, family: 'IPv6' }) } }),
      send: async (datagram: Datagram) => { sent.push(datagram.address); return { sent: true as const } },
      localPort: 4000
    } as unknown as BoundUdpSocket
    const bind4 = vi.fn<Bind>()
    const bound = await bindThroughNat64(bind4, async () => socket, async () => '64:ff9b:0:0:0:0')([{ lo: 0, hi: 0 }], signal, 'network')
    await bound.send({ data: new Uint8Array(1), address: '9.9.9.9', port: 53, family: 'IPv4' })
    expect(sent).toEqual(['64:ff9b:0:0:0:0:9.9.9.9'])
    expect((await bound.readable.getReader().read()).value).toMatchObject({ address: '9.9.9.9', family: 'IPv4' })
    expect(bound.localAddress).toBe('0.0.0.0')
    expect(bind4).not.toHaveBeenCalled()
  })

  it('opens a bind that names IPv6 as it is asked, and hands the family on', async () => {
    const socket = {} as BoundUdpSocket
    const bind = vi.fn<Bind>(async () => socket)
    const bind6 = vi.fn<Bind>()
    const own = (): undefined => undefined
    for (const family of ['ipv6', 'both'] as const) {
      expect(await bindThroughNat64(bind, bind6, async () => '64:ff9b:0:0:0:0')([{ lo: 1, hi: 1 }], signal, 'local', undefined, family, own)).toBe(socket)
      expect(bind).toHaveBeenLastCalledWith([{ lo: 1, hi: 1 }], signal, 'local', undefined, family, own)
    }
    expect(bind6).not.toHaveBeenCalled()
  })

  it('dials from the port its holder named, on either network: a hole is punched from that port alone', async () => {
    const dial = vi.fn<Dial>(async () => answering('1.1.1.1'))
    await throughNat64(dial, async () => undefined)(['1.1.1.1'], 4001, signal, 40_001)
    await throughNat64(dial, async () => '64:ff9b:0:0:0:0')(['1.1.1.1'], 4001, signal, 40_001)
    expect(dial.mock.calls).toEqual([[['1.1.1.1'], 4001, signal, 40_001], [['64:ff9b:0:0:0:0:1.1.1.1'], 4001, signal, 40_001]])
  })

  it('changes nothing on any other network', async () => {
    const socket = answering('1.1.1.1')
    const dial = vi.fn<Dial>(async () => socket)
    expect(await throughNat64(dial, async () => undefined)(['1.1.1.1'], 443, signal)).toBe(socket)
    expect(dial).toHaveBeenCalledWith(['1.1.1.1'], 443, signal)
  })
})
