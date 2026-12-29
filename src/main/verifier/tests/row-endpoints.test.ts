// What a call that serves a row another integration brought is given of that row's server: the fetch is made for this call, on its route, and is the declaring integration's own request.
import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { EndpointTransport } from '../../../protocols/verifier-host/endpoint-fence.js'
import type { TunnelRoute } from '../../../protocols/verifier-host/protocol.js'
import { rowEndpointsOf } from '../row-endpoints.js'
import type { RowEndpointWorld } from '../row-endpoints.js'
import { rowTransportOf } from '../row-endpoint-transport.js'

const SERVER = 'integration:https://server.example#gw' as Principal
const READER = 'integration:https://reader.example#reader' as Principal
const DECLARED = { name: 'Gateway Co', origin: 'https://gateway.example', principal: SERVER }
const PUBLIC = '93.184.216.34'

/** A world with one transport per route, each recording what it sent, the meter's and the running set's answers by principal. */
function world (overrides: Partial<RowEndpointWorld> = {}) {
  const sent: Array<{ route: TunnelRoute | 'own', url: string }> = []
  const asked: Array<TunnelRoute | undefined> = []
  const metered: Principal[] = []
  const transportOf = async (route: TunnelRoute | undefined): Promise<EndpointTransport> => {
    asked.push(route)
    return { resolveHost: async () => [PUBLIC], fetch: async (url) => { sent.push({ route: route ?? 'own', url }); return new Response('block') }, directFetch: async () => { throw new Error('not dialled') }, direct: false }
  }
  const made = rowEndpointsOf({ transportOf, allowLoopback: () => false, runs: () => true, meter: (principal) => { metered.push(principal); return true }, ...overrides })
  return { sent, asked, metered, endpointFor: made }
}

const live = (route?: TunnelRoute) => ({ ...(route === undefined ? {} : { route }), signal: new AbortController().signal })

describe("a call's way to the server of a row another integration brought", () => {
  it('reaches the declared origin and no other, whatever the reader asks for', async () => {
    const { endpointFor, sent } = world()
    const endpoint = endpointFor(live())(DECLARED)
    await endpoint?.fetch('/ipfs/bafy')
    for (const path of ['https://evil.example/x', '//evil.example/x@', '@evil.example', 'evil.example']) await endpoint?.fetch(path).catch(() => {})
    expect(sent.map((each) => each.url)).toEqual(['https://gateway.example/ipfs/bafy', 'https://gateway.example//evil.example/x@'])
    expect(endpoint).toMatchObject({ name: 'Gateway Co', origin: 'https://gateway.example' })
  })

  it('goes through the tunnel the call is on: the transport is the one of that route, asked for each request', async () => {
    const { endpointFor, sent, asked } = world()
    await endpointFor(live('nym'))(DECLARED)?.fetch('/a')
    await endpointFor(live())(DECLARED)?.fetch('/b')
    expect(sent).toEqual([{ route: 'nym', url: 'https://gateway.example/a' }, { route: 'own', url: 'https://gateway.example/b' }])
    expect(asked).toEqual(['nym', undefined])
  })

  it("counts each request to the integration that declared the server and never to the reader's", async () => {
    const { endpointFor, metered } = world()
    const endpoint = endpointFor(live())(DECLARED)
    await endpoint?.fetch('/a')
    await endpoint?.fetch('/b')
    expect(metered).toEqual([SERVER, SERVER])
    expect(metered).not.toContain(READER)
  })

  it('answers unavailable for a row of an integration that is off or removed, asking nothing', async () => {
    let on = true
    const { endpointFor, sent, asked, metered } = world({ runs: (principal) => on && principal === SERVER })
    const endpoint = endpointFor(live())(DECLARED)
    await endpoint?.fetch('/a')
    on = false
    await expect(endpoint?.fetch('/b')).rejects.toMatchObject({ code: 'unavailable' })
    expect(sent).toHaveLength(1)
    expect(asked).toHaveLength(1)
    expect(metered).toHaveLength(1)
  })

  it('is told of no server for an origin an endpoint may not be', () => {
    const { endpointFor } = world()
    expect(endpointFor(live())({ ...DECLARED, origin: 'http://gateway.example' })).toBeUndefined()
  })
})

describe('the transport of a route', () => {
  const deps = () => {
    const calls: string[] = []
    return {
      calls,
      transportOf: rowTransportOf({
        fetchOn: (route) => async (url) => { calls.push(`${route ?? 'own'} ${url}`); return new Response('') },
        resolveHost: async (host) => { calls.push(`resolve ${host}`); return [PUBLIC] },
        directFetch: async () => { calls.push('direct'); return new Response('') },
        noProxy: async () => true,
        ownTunnelled: () => false
      })
    }
  }

  it("on a tunnel is that tunnel's fetch, resolved at its far end and never dialled or resolved here", async () => {
    const { transportOf, calls } = deps()
    const transport = await transportOf('socks5', 'https://gateway.example')
    expect(transport).toMatchObject({ farEnd: true, direct: false })
    await transport.fetch('https://gateway.example/x')
    expect(calls).toEqual(['socks5 https://gateway.example/x'])
    await expect(transport.resolveHost('gateway.example')).rejects.toThrow()
    await expect(transport.directFetch('https://gateway.example/x', {}, [PUBLIC])).rejects.toThrow()
    expect(calls).toHaveLength(1)
  })

  it("on this computer's own route is the browser's own request, pinned to the checked address when no proxy applies, and far-end resolved when the whole browser is tunnelled", async () => {
    const { transportOf } = deps()
    expect(await transportOf(undefined, 'https://gateway.example')).toMatchObject({ farEnd: false, direct: true })
    const tunnelled = rowTransportOf({ fetchOn: () => async () => new Response(''), resolveHost: async () => [], directFetch: async () => new Response(''), noProxy: async () => true, ownTunnelled: () => true })
    expect(await tunnelled(undefined, 'https://gateway.example')).toMatchObject({ farEnd: true, direct: false })
  })
})
