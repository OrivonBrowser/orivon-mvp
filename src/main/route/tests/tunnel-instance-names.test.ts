// The routes an integration's instance on a tunnel is given: a name under a domain found for another carrier is refused before the tunnel is asked, for a connection and for each datagram, since the
// tunnel's far end would look it up and learn what the person is about to open. The words are those of a name that does not resolve, so the integration learns nothing of which domains are found.
import { describe, expect, it, vi } from 'vitest'
import type { RoutedDatagram } from '../../../broker/route/provider.js'
import type { FoundDomain } from '../../../protocols/found-domains.js'

const X = 'integration:https://x.example#tunnel'
let record: Partial<FoundDomain>
vi.mock('../tunnel-domains-subsystem.js', () => ({ foundDomains: () => ({ list: () => [record], foundFor: (host: string) => host.toLowerCase().replace(/\.$/, '').endsWith('.tunnelled') ? record : undefined }) }))
const { tunnelRoutes } = await import('../found-domain-reading.js')

const signal = new AbortController().signal
const PRINCIPAL = 'integration:https://caller.example#names'

function world (carrier: FoundDomain['carrier'], state: 'on' | 'off' = 'on') {
  record = { domain: 'tunnelled', carrier, state } as unknown as Partial<FoundDomain>
  const asked: string[] = []
  const sent: string[] = []
  const via = vi.fn(() => () => ({
    provider: {
      connect: async (host: string) => { asked.push(host); throw new Error('the tunnel was asked for a connection') },
      udp: async () => ({ send: async (datagram: RoutedDatagram) => { sent.push(datagram.host) }, onDatagram: () => {}, onClose: () => {}, close: async () => {} })
    }
  }))
  const routes = { hub: { routeVia: via }, tunnelSupplier: (key: string) => key === 't-x' ? X : undefined } as never
  const provider = (key: string) => tunnelRoutes(routes, { log: () => {} })(key)(PRINCIPAL)?.provider
  return { asked, sent, provider }
}

describe('a name under a found domain asked of an integration\'s instance on a tunnel', () => {
  it('is refused for a connection, in the words of a name that does not resolve, before the tunnel is asked', async () => {
    const { asked, provider } = world({ kind: 'socks5' } as FoundDomain['carrier'])
    for (const host of ['shop.tunnelled', 'SHOP.Tunnelled.']) {
      await expect(provider('nym')?.connect(host, 80, signal), host).rejects.toMatchObject({ code: 'unreachable', message: `could not resolve ${host}` })
    }
    expect(asked).toEqual([])
  })

  it('is refused in a datagram too, and every other datagram is sent', async () => {
    const { sent, provider } = world({ kind: 'socks5' } as FoundDomain['carrier'])
    const udp = await provider('nym')?.udp?.(signal)
    await expect(udp?.send({ host: 'shop.tunnelled', port: 53, data: new Uint8Array(1) })).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve shop.tunnelled' })
    await udp?.send({ host: 'example.com', port: 53, data: new Uint8Array(1) })
    await udp?.send({ host: '93.184.216.34', port: 53, data: new Uint8Array(1) })
    expect(sent).toEqual(['example.com', '93.184.216.34'])
  })

  it('goes through the tunnel it was found for, unless the person switched the domain off', async () => {
    const carrier = { kind: 'integration', principal: X } as unknown as FoundDomain['carrier']
    await expect(world(carrier).provider('t-x')?.connect('shop.tunnelled', 80, signal)).rejects.toThrow('the tunnel was asked for a connection')
    await expect(world(carrier).provider('nym')?.connect('shop.tunnelled', 80, signal)).rejects.toThrow('could not resolve shop.tunnelled')
    await expect(world(carrier, 'off').provider('t-x')?.connect('shop.tunnelled', 80, signal)).rejects.toThrow('could not resolve shop.tunnelled')
  })

  it('still reaches a name that is not one', async () => {
    await expect(world({ kind: 'socks5' } as FoundDomain['carrier']).provider('nym')?.connect('example.com', 443, signal)).rejects.toThrow('the tunnel was asked for a connection')
  })
})
