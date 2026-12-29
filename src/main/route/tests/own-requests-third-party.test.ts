// Orivon's own requests while the whole browser is on the third-party tunnel: they leave through that tunnel's route or do not
// happen. The seam hands the default session's tunnel to whoever asks, and with this tunnel chosen that session is pointed at the
// integration's server, so a tunnel that cannot carry the request fails it as a stopped tunnel does, never on the ordinary or the
// direct way.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ownFetch, ownNodeEndpoint, ownRouteFor, setOwnRequests } from '../own-requests.js'
import type { OwnRequests } from '../own-requests.js'
import type { FoundDomain } from '../../../protocols/found-domains.js'

const ordinary = vi.fn(async () => new Response('ordinary'))
const direct = vi.fn(async () => new Response('direct'))
const SESSION = { name: 'system' }
const SOCKS5_RECORD: FoundDomain = { domain: '.tunnelled', carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state: 'on' }
const foundFor = (host: string): FoundDomain | undefined => host.endsWith('.tunnelled') ? SOCKS5_RECORD : undefined

function onThirdParty (tunnel: (url: string) => Promise<Response>, extra: Partial<OwnRequests> = {}): void {
  setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, foundFor, carries: () => false, ...extra })
}
afterEach(() => { setOwnRequests(undefined); vi.clearAllMocks() })

describe('Orivon\'s own requests with the whole browser on the third-party tunnel', () => {
  it('leave through the tunnel, for the browser and for an origin that follows it', async () => {
    onThirdParty(async () => new Response('integration'))

    expect(await (await ownFetch(ordinary)('https://updates.example/latest')).text()).toBe('integration')
    expect(await (await ownFetch(ordinary, 'https://site.example')('https://site.example/orivon.json')).text()).toBe('integration')
    expect(ownRouteFor()).toBe('tunnel')
    expect(ordinary).not.toHaveBeenCalled()
    expect(direct).not.toHaveBeenCalled()
  })

  it('fail as a stopped tunnel fails when it cannot carry them, and are not sent the ordinary or the direct way instead', async () => {
    onThirdParty(async () => { throw new Error('the tunnel is not answering') })

    await expect(ownFetch(ordinary)('https://updates.example/latest')).rejects.toThrow('the tunnel is not answering')
    await expect(ownFetch(ordinary, 'https://site.example')('https://site.example/orivon.json')).rejects.toThrow('the tunnel is not answering')
    expect(ordinary).not.toHaveBeenCalled()
    expect(direct).not.toHaveBeenCalled()
  })

  it('never carry a name under a domain found for the person\'s own proxy, which only that proxy resolves', async () => {
    const tunnel = vi.fn(async () => new Response('integration'))
    onThirdParty(tunnel)

    await expect(ownFetch(ordinary)('http://shop.tunnelled/x')).rejects.toThrow(/opens only through it/)
    expect(tunnel).not.toHaveBeenCalled()
  })

  it('give a local node the tunnel\'s endpoint, and refuse it in words when the tunnel cannot carry it', async () => {
    const endpoint = { host: '127.0.0.1', port: 4242, userId: 'node', password: 'secret' }
    onThirdParty(async () => new Response('integration'), { nodeEndpoint: async (key) => { if (key === 'ipfs') return endpoint; throw new Error('the tunnel you installed is not running') } })

    expect(await ownNodeEndpoint('ipfs')).toEqual(endpoint)
    await expect(ownNodeEndpoint('swarm')).rejects.toThrow('the tunnel you installed is not running')
  })
})
