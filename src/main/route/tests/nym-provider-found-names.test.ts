// Nym is never the carrier of a domain found for a proxy, and its tunnel looks names up at a public resolver: a name under a found domain must be refused before the
// provider asks for the tunnel, as a name that does not resolve, so that the app learns nothing of which domains the person's proxy resolves.

import { describe, expect, it, vi } from 'vitest'
import type { RoutedUdp } from '../../../broker/route/provider.js'

const sent: string[] = []
const inner: RoutedUdp = {
  send: async (datagram) => { sent.push(datagram.host) },
  onDatagram: () => {},
  onClose: () => {},
  close: async () => {}
}
vi.mock('../../../broker/route/socks5.js', () => ({
  createSocks5Provider: () => ({
    connect: async () => { throw new Error('the tunnel was asked for a connection') },
    udp: async () => inner
  })
}))
const { createNymProvider } = await import('../nym-provider.js')

const signal = new AbortController().signal
const found = (host: string): boolean => host.toLowerCase().replace(/\.$/, '').endsWith('.tunnelled')

describe('a name under a found domain asked of Nym', () => {
  it('is refused as unreachable, in the words of a name that does not resolve, before the tunnel is asked for', async () => {
    let ensured = 0
    const provider = createNymProvider({ ensure: async () => { ensured += 1; return { port: 1, secret: 's' } } }, 'user', found)
    for (const host of ['shop.tunnelled', 'SHOP.Tunnelled.']) {
      await expect(provider.connect(host, 80, signal), host).rejects.toMatchObject({ code: 'unreachable', message: `could not resolve ${host}` })
    }
    expect(ensured).toBe(0)
  })

  it('is refused in a datagram too, and every other datagram is sent', async () => {
    const provider = createNymProvider({ ensure: async () => ({ port: 1, secret: 's' }) }, 'user', found)
    const udp = await (provider.udp as NonNullable<typeof provider.udp>)(signal)
    await expect(udp.send({ host: 'shop.tunnelled', port: 53, data: new Uint8Array(1) })).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve shop.tunnelled' })
    await udp.send({ host: 'example.com', port: 53, data: new Uint8Array(1) })
    await udp.send({ host: '93.184.216.34', port: 53, data: new Uint8Array(1) })
    expect(sent).toEqual(['example.com', '93.184.216.34'])
  })

  it('still reaches a name that is not one', async () => {
    const provider = createNymProvider({ ensure: async () => ({ port: 1, secret: 's' }) }, 'user', found)
    await expect(provider.connect('example.com', 443, signal)).rejects.toThrow('the tunnel was asked for a connection')
  })

  it('asks the browser\'s own record when it is handed none, which holds nothing before its subsystem starts', async () => {
    const provider = createNymProvider({ ensure: async () => ({ port: 1, secret: 's' }) }, 'user')
    await expect(provider.connect('shop.tunnelled', 80, signal)).rejects.toThrow('the tunnel was asked for a connection')
  })
})
