import { describe, expect, it } from 'vitest'
import { RedirectRefused } from '../../gateways/gateways.js'
import { endpointOrigin, fencedEndpoint } from '../endpoint-fence.js'
import type { EndpointTransport } from '../endpoint-fence.js'

const ENDPOINT = 'https://gateway.example'
const PUBLIC = '93.184.216.34'
const init = (): { readonly headers: Record<string, string>, readonly signal: AbortSignal } => ({ headers: { accept: 'application/vnd.ipld.raw' }, signal: new AbortController().signal })

interface Rig {
  readonly transport: EndpointTransport
  readonly resolved: string[]
  readonly sent: string[]
  readonly dialled: Array<{ url: string, addresses: readonly string[] }>
}

/** A transport that answers `reply` to whatever it is asked, and keeps what each path was asked of it. */
function rig (dns: Record<string, string[]> = { 'gateway.example': [PUBLIC] }, options: { direct?: boolean, farEnd?: boolean, reply?: () => Response } = {}): Rig {
  const resolved: string[] = []
  const sent: string[] = []
  const dialled: Rig['dialled'] = []
  const reply = options.reply ?? ((): Response => new Response('block', { status: 200 }))
  const transport: EndpointTransport = {
    resolveHost: async (name) => { resolved.push(name); return dns[name] ?? [] },
    fetch: async (url) => { sent.push(url); return reply() },
    directFetch: async (url, _init, addresses) => { dialled.push({ url, addresses }); return reply() },
    direct: options.direct === true,
    ...(options.farEnd === true && { farEnd: true })
  }
  return { transport, resolved, sent, dialled }
}

const refusalOf = async (endpoint: string, url: string, h: Rig, allowLoopback = false): Promise<string> => {
  const error = await fencedEndpoint(endpoint, h.transport, { allowLoopback, label: 'an installed source' })(url, init()).then(() => undefined, (e: unknown) => e)
  if (!(error instanceof Error)) throw new Error(`${url} was allowed`)
  return error.message
}

describe('endpointOrigin', () => {
  it.each([
    ['https://gateway.example', 'https://gateway.example'],
    ['https://gateway.example/', 'https://gateway.example'],
    ['HTTPS://Gateway.Example:443/', 'https://gateway.example'],
    ['https://127.0.0.1:8443', 'https://127.0.0.1:8443']
  ])('reads %s as the origin %s', (raw, origin) => {
    expect(endpointOrigin(raw)).toBe(origin)
  })

  it.each([
    ['plain http', 'http://gateway.example'],
    ['credentials', 'https://user:pw@gateway.example'],
    ['a path', 'https://gateway.example/ipfs'],
    ['a query', 'https://gateway.example/?x=1'],
    ['a fragment', 'https://gateway.example/#x'],
    ['not a URL', 'gateway.example'],
    ['an empty string', ''],
    ['another scheme', 'ftp://gateway.example']
  ])('refuses %s', (_what, raw) => {
    expect(endpointOrigin(raw)).toBeUndefined()
  })

  it('refuses what is not text', () => {
    expect(endpointOrigin(undefined)).toBeUndefined()
    expect(endpointOrigin(443)).toBeUndefined()
  })
})

describe('fencedEndpoint, what it lets through', () => {
  it('asks the endpoint for a path of its own origin, after resolving its name to public addresses', async () => {
    const h = rig()
    const response = await fencedEndpoint(ENDPOINT, h.transport, { allowLoopback: false, label: 'an installed source' })(`${ENDPOINT}/ipfs/bafy?format=raw`, init())
    expect(await response.text()).toBe('block')
    expect(h.sent).toEqual([`${ENDPOINT}/ipfs/bafy?format=raw`])
    expect(h.resolved).toEqual(['gateway.example'])
  })

  it('dials the address the fence checked, and no other request, when no proxy applies', async () => {
    const h = rig(undefined, { direct: true })
    await fencedEndpoint(ENDPOINT, h.transport, { allowLoopback: false, label: 'an installed source' })(`${ENDPOINT}/ipfs/bafy?format=raw`, init())
    expect(h.dialled).toEqual([{ url: `${ENDPOINT}/ipfs/bafy?format=raw`, addresses: [PUBLIC] }])
    expect(h.sent).toEqual([])
  })

  it('resolves no name on this computer when the far end of a tunnel does, and refuses a name only a local network means anything by', async () => {
    const h = rig(undefined, { farEnd: true })
    await fencedEndpoint(ENDPOINT, h.transport, { allowLoopback: false, label: 'an installed source' })(`${ENDPOINT}/ipfs/bafy`, init())
    expect(h.resolved).toEqual([])
    expect(h.sent).toHaveLength(1)
    expect(await refusalOf('https://printer.local', 'https://printer.local/ipfs/bafy', h)).toMatch(/not a public name/)
  })
})

describe('fencedEndpoint, what it refuses', () => {
  it('refuses a URL of another origin than the endpoint it was made for, before resolving anything', async () => {
    const h = rig({ 'other.example': [PUBLIC], 'gateway.example': [PUBLIC] })
    expect(await refusalOf(ENDPOINT, 'https://other.example/ipfs/bafy', h)).toBe('an installed source may not reach https://other.example')
    expect(await refusalOf(ENDPOINT, 'http://gateway.example/ipfs/bafy', h)).toBe('an installed source may not reach http://gateway.example')
    expect(await refusalOf(ENDPOINT, 'not a url', h)).toBe('an installed source may not reach not a url')
    expect(h.resolved).toEqual([])
    expect(h.sent).toEqual([])
  })

  it.each([
    ['a name that resolves to a private address', 'private.example', ['10.0.0.8'], /resolves to 10\.0\.0\.8, which is not a public address/],
    ['a name that resolves to loopback among public addresses', 'rebind.example', [PUBLIC, '127.0.0.1'], /127\.0\.0\.1, which is not a public address/],
    ['a name that resolves to link-local', 'metadata.example', ['169.254.169.254'], /not a public address/],
    ['a name that resolves to nothing', 'none.example', [], /resolved to no address/]
  ])('refuses %s', async (_what, name, addresses, message) => {
    const h = rig({ [name]: addresses })
    expect(await refusalOf(`https://${name}`, `https://${name}/ipfs/bafy`, h)).toMatch(message)
    expect(h.sent).toEqual([])
  })

  it.each([
    ['a loopback literal', 'https://127.0.0.1'],
    ['an IPv6 loopback literal', 'https://[::1]'],
    ['a private literal', 'https://192.168.1.10'],
    ['a link-local literal', 'https://169.254.169.254'],
    ['localhost', 'https://localhost'],
    ['a name under localhost', 'https://app.localhost'],
    ['a port other than 443', 'https://gateway.example:8443']
  ])('refuses %s', async (_what, endpoint) => {
    const h = rig()
    expect(await refusalOf(endpoint, `${endpoint}/ipfs/bafy`, h)).toMatch(/not a public|only port 443/)
    expect(h.sent).toEqual([])
    expect(h.dialled).toEqual([])
  })

  it('refuses a host that is a protocol host of this browser, which would reach the verifier itself', async () => {
    expect(await refusalOf('https://bisq.eth.orivon', 'https://bisq.eth.orivon/ipfs/bafy', rig())).toMatch(/not a public name/)
  })

  it('does not follow a redirect, whichever way the request went', async () => {
    const redirect = (): Response => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } })
    for (const direct of [false, true]) {
      const h = rig(undefined, { direct, reply: redirect })
      const error = await fencedEndpoint(ENDPOINT, h.transport, { allowLoopback: false, label: 'an installed source' })(`${ENDPOINT}/ipfs/bafy`, init()).then(() => undefined, (e: unknown) => e)
      expect(error).toBeInstanceOf(RedirectRefused)
    }
  })
})

describe('fencedEndpoint, on this computer', () => {
  it('refuses a loopback endpoint in an ordinary build, and allows it on any port in a test build', async () => {
    const h = rig({ localhost: ['127.0.0.1'] })
    expect(await refusalOf('https://127.0.0.1:9443', 'https://127.0.0.1:9443/ipfs/bafy', h)).toMatch(/not a public address|only port/)
    const response = await fencedEndpoint('https://127.0.0.1:9443', h.transport, { allowLoopback: true, label: 'an installed source' })('https://127.0.0.1:9443/ipfs/bafy', init())
    expect(response.status).toBe(200)
    expect(h.sent).toEqual(['https://127.0.0.1:9443/ipfs/bafy'])
  })

  it('still refuses a private address in a test build', async () => {
    expect(await refusalOf('https://192.168.1.10', 'https://192.168.1.10/ipfs/bafy', rig(), true)).toMatch(/not a public address/)
  })
})
