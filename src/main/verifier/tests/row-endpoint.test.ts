// The fetch a reader is given for a row another integration brought with an `endpoint`: it reaches that one origin, only for a path, only to read, with no header that
// names who asks, and only an address the fence lets through; a reader that asks anything else is refused before any request is made.
import { describe, expect, it } from 'vitest'
import type { EndpointTransport } from '../../../protocols/verifier-host/endpoint-fence.js'
import { rowEndpointOf } from '../row-endpoint.js'
import type { RowOwner } from '../row-endpoint.js'

const DECLARED = { name: 'Gateway Co', origin: 'https://gateway.example' }
const PUBLIC = '93.184.216.34'

function rig (dns: Record<string, string[]> = { 'gateway.example': [PUBLIC] }) {
  const sent: Array<{ url: string, method?: string, headers: Record<string, string> }> = []
  const resolved: string[] = []
  const transport: EndpointTransport = {
    resolveHost: async (name) => { resolved.push(name); return dns[name] ?? [] },
    fetch: async (url, init) => { sent.push({ url, ...(init?.method === 'HEAD' ? { method: init.method } : {}), headers: { ...(init?.headers as Record<string, string> | undefined) } }); return new Response('block', { status: 200 }) },
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    direct: false
  }
  return { transport, sent, resolved }
}

const endpointOf = (world = rig(), owner: RowOwner = { runs: () => true, meter: () => true }) => {
  const endpoint = rowEndpointOf(DECLARED, world.transport, { allowLoopback: false, owner })
  if (endpoint === undefined) throw new Error('no endpoint')
  return endpoint
}

describe('the endpoint a reader is given for a row another integration brought', () => {
  it("names the row's own integration and its one origin, and reads a path of that origin", async () => {
    const world = rig()
    const endpoint = endpointOf(world)
    expect(endpoint).toMatchObject({ name: 'Gateway Co', origin: 'https://gateway.example' })
    const response = await endpoint.fetch('/ipfs/bafy?format=raw', { headers: { Accept: 'application/vnd.ipld.raw' } })
    expect(await response.text()).toBe('block')
    expect(world.sent).toEqual([{ url: 'https://gateway.example/ipfs/bafy?format=raw', headers: { accept: 'application/vnd.ipld.raw' } }])
  })

  it('refuses a request that names any other server, before anything is looked up or sent', async () => {
    const world = rig()
    const endpoint = endpointOf(world)
    for (const path of ['https://evil.example/x', '@evil.example/x', 'evil.example/x', '/x#frag', '/a b', '/a\nb', '', `/${'a'.repeat(2048)}`]) {
      await expect(endpoint.fetch(path), JSON.stringify(path.slice(0, 20))).rejects.toThrow()
    }
    expect(world.sent).toEqual([])
    expect(world.resolved).toEqual([])
  })

  it('stays on its origin for a path that looks like another host: the request is the origin and the path joined, whatever the path says', async () => {
    const world = rig()
    await endpointOf(world).fetch('//evil.example/x')
    expect(world.sent.map((each) => each.url)).toEqual(['https://gateway.example//evil.example/x'])
    expect(world.resolved).toEqual(['gateway.example'])
  })

  it('only reads, and sends no header that says who asks or what the person holds', async () => {
    const world = rig()
    const endpoint = endpointOf(world)
    await expect(endpoint.fetch('/x', { method: 'POST' as never })).rejects.toThrow()
    await endpoint.fetch('/x', { method: 'HEAD', headers: { Cookie: 'a=b', Authorization: 'Bearer x', Range: 'bytes=0-9', 'X-Orivon-Partition': 'k', Accept: '*/*' } })
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.headers).toEqual({ range: 'bytes=0-9', accept: '*/*' })
    // Asked as HEAD, so the server sends no file.
    expect(world.sent[0]?.method).toBe('HEAD')
  })

  it('sends no validator: an if-none-match could only be answered by a 304, which is refused as the redirect it reads as', async () => {
    const world = rig()
    await endpointOf(world).fetch('/x', { headers: { 'If-None-Match': '"v1"', 'if-modified-since': 'Wed, 21 Oct 2015 07:28:00 GMT', Accept: '*/*' } })
    expect(world.sent[0]?.headers).toEqual({ accept: '*/*' })
  })

  it('is held to the fence: a server whose name leads to a private address is never asked', async () => {
    const inside = rig({ 'gateway.example': ['10.0.0.5'] })
    await expect(endpointOf(inside).fetch('/x')).rejects.toThrow()
    expect(inside.sent).toEqual([])
  })

  it('gives no way to a server that is not an origin an endpoint may be', () => {
    for (const origin of ['http://gateway.example', 'https://user:pw@gateway.example', 'https://gateway.example/path', 'gateway.example', '']) {
      expect(rowEndpointOf({ name: 'X', origin }, rig().transport, { allowLoopback: false, owner: { runs: () => true, meter: () => true } }), origin).toBeUndefined()
    }
  })
  it('answers unavailable, before anything is looked up or sent, once the integration that declared the server is off or removed', async () => {
    const world = rig()
    let running = true
    const endpoint = endpointOf(world, { runs: () => running, meter: () => true })
    await endpoint.fetch('/x')
    running = false
    await expect(endpoint.fetch('/x')).rejects.toMatchObject({ code: 'unavailable' })
    expect(world.sent).toHaveLength(1)
    expect(world.resolved).toEqual(['gateway.example'])
  })

  it('counts each request to the integration that declared the server, and sends none that its own rate refuses', async () => {
    const world = rig()
    let counted = 0
    const endpoint = endpointOf(world, { runs: () => true, meter: () => { counted += 1; return counted <= 2 } })
    await endpoint.fetch('/a')
    await endpoint.fetch('/b')
    await expect(endpoint.fetch('/c')).rejects.toMatchObject({ code: 'limit' })
    expect(counted).toBe(3)
    expect(world.sent.map((each) => each.url)).toEqual(['https://gateway.example/a', 'https://gateway.example/b'])
  })

  it('counts nothing for a request it refuses for its path or method', async () => {
    let counted = 0
    const endpoint = endpointOf(rig(), { runs: () => true, meter: () => { counted += 1; return true } })
    await expect(endpoint.fetch('https://evil.example/x')).rejects.toThrow()
    await expect(endpoint.fetch('/x', { method: 'POST' as never })).rejects.toThrow()
    expect(counted).toBe(0)
  })

  it('refuses a redirect, to the same origin or another, and sends no second request', async () => {
    const world = rig()
    const redirecting: EndpointTransport = { ...world.transport, fetch: async (url, init) => { world.sent.push({ url, headers: {} }); return new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } }) } }
    const endpoint = rowEndpointOf(DECLARED, redirecting, { allowLoopback: false, owner: { runs: () => true, meter: () => true } })
    await expect(endpoint?.fetch('/x')).rejects.toMatchObject({ name: 'RedirectRefused' })
    expect(world.sent).toHaveLength(1)
  })
})
