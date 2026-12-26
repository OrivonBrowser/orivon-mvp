import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_ROUTER } from '../../name-router.js'
import { checkUrl, namesItsAddress } from '../url-fence.js'
import type { FenceHost } from '../url-fence.js'
import { routeDomains, routeFound, routeNothing } from '../../tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const HTTPS = { scheme: 'https', ports: ['443'] } as const
const HTTP = { scheme: 'http', ports: ['80'] } as const

function host (dns: Record<string, string[]> = { 'site.example': ['93.184.216.34'] }, farEnd?: true): FenceHost & { asked: string[] } {
  const asked: string[] = []
  return { asked, resolveHost: async (name) => { asked.push(name); return dns[name] ?? [] }, ...(farEnd === true && { farEnd }) }
}

const refusal = async (url: string, h: FenceHost, policy: Parameters<typeof checkUrl>[2]): Promise<string> => {
  const check = await checkUrl(url, h, policy)
  if (check.ok) throw new Error(`${url} was allowed`)
  return check.refusal
}

describe('checkUrl', () => {
  it('allows https on 443 at the addresses the name resolved to', async () => {
    expect(await checkUrl('https://site.example/x', host(), HTTPS)).toEqual({ ok: true, addresses: ['93.184.216.34'] })
    expect(await checkUrl('https://site.example:443/x', host(), HTTPS)).toMatchObject({ ok: true })
    expect(await checkUrl('https://93.184.216.34/x', host(), HTTPS)).toEqual({ ok: true, addresses: ['93.184.216.34'] })
  })

  it('allows http on 80 only under an http policy, and https only under an https one', async () => {
    expect(await checkUrl('http://site.example/x', host(), HTTP)).toMatchObject({ ok: true })
    expect(await refusal('http://site.example/x', host(), HTTPS)).toBe('only https is allowed, not http:')
    expect(await refusal('https://site.example/x', host(), HTTP)).toBe('only http is allowed, not https:')
  })

  it('refuses a non-default port, before resolving', async () => {
    const h = host()
    expect(await refusal('https://site.example:8443/x', h, HTTPS)).toBe('only port 443 is allowed, not 8443')
    expect(await refusal('http://site.example:8080/x', h, HTTP)).toBe('only port 80 is allowed, not 8080')
    expect(h.asked).toEqual([])
  })

  it('names every port a policy allows', async () => {
    const h = host()
    expect(await checkUrl('https://site.example:8443/x', h, { scheme: 'https', ports: ['443', '8443'] })).toMatchObject({ ok: true })
    expect(await refusal('https://site.example:9/x', h, { scheme: 'https', ports: ['443', '8443'] })).toBe('only ports 443, 8443 are allowed, not 9')
  })

  it('refuses credentials, a malformed URL and a protocol host', async () => {
    expect(await refusal('https://user:pw@site.example/', host(), HTTPS)).toBe('credentials in the URL')
    expect(await refusal('not a url', host(), HTTPS)).toMatch(/^not a URL/)
    expect(await refusal('https://vitalik.eth/', host(), HTTPS)).toMatch(/not a public name/)
  })

  it('refuses loopback, LAN and link-local, as literals and as what a name resolves to', async () => {
    const dns = { 'rebind.example': ['93.184.216.34', '127.0.0.1'], 'lan.example': ['192.168.1.10'], 'none.example': [] as string[] }
    for (const url of ['https://127.0.0.1/', 'https://[::1]/', 'https://10.0.0.1/', 'https://192.168.1.10/', 'https://169.254.169.254/', 'https://localhost/', 'https://app.localhost/', 'https://rebind.example/', 'https://lan.example/', 'https://none.example/']) {
      expect(await checkUrl(url, host(dns), HTTPS)).toMatchObject({ ok: false })
    }
  })

  it('refuses a host on this computer unless the policy allows loopback, and then on any port', async () => {
    const h = host()
    expect(await refusal('http://127.0.0.1:8080/', h, HTTP)).toMatch(/not a public address|only port/)
    const open = { ...HTTP, allowLoopback: true }
    expect(await checkUrl('http://127.0.0.1:8080/x', h, open)).toEqual({ ok: true, addresses: ['127.0.0.1'] })
    expect(await checkUrl('http://[::1]:8080/x', h, open)).toEqual({ ok: true, addresses: ['::1'] })
    expect(await checkUrl('http://localhost:8080/x', h, open)).toEqual({ ok: true, addresses: ['127.0.0.1'] })
    expect(await checkUrl('http://fixture.localhost:8080/x', h, open)).toEqual({ ok: true, addresses: ['127.0.0.1'] })
    expect(h.asked).toEqual([])
  })

  it('keeps refusing a LAN address, a name that resolves to one, and a non-default port on a public host, whatever allowLoopback says', async () => {
    const h = host({ 'lan.example': ['192.168.1.10'], 'site.example': ['93.184.216.34'] })
    const open = { ...HTTP, allowLoopback: true }
    expect(await checkUrl('http://192.168.1.10:8080/', h, open)).toMatchObject({ ok: false })
    expect(await checkUrl('http://169.254.169.254/', h, open)).toMatchObject({ ok: false })
    expect(await checkUrl('http://lan.example/', h, open)).toMatchObject({ ok: false })
    expect(await refusal('http://site.example:8080/', h, open)).toBe('only port 80 is allowed, not 8080')
  })

  it('checks the far end only by the shape of a name, resolving nothing here', async () => {
    const h = host({}, true)
    expect(await checkUrl('https://site.example/', h, HTTPS)).toEqual({ ok: true, addresses: [] })
    expect(await refusal('https://printer.local/', h, HTTPS)).toMatch(/not a public name/)
    expect(await refusal('https://intranet/', h, HTTPS)).toMatch(/not a public name/)
    expect(await refusal('https://printer.local./', h, HTTPS)).toMatch(/not a public name/)
    expect(await refusal('https://localhost./', h, HTTPS)).toMatch(/not a public name/)
    expect(await refusal('https://127.0.0.1/', h, HTTPS)).toMatch(/not a public address/)
    expect(h.asked).toEqual([])
  })
})

describe('checkUrl, a name for this computer', () => {
  it('is refused with any number of root dots, before any resolver is asked and whether this computer or a tunnel\'s far end would look it up', async () => {
    for (const name of ['localhost', 'app.localhost']) {
      for (const dots of ['', '.', '..', '...']) {
        for (const farEnd of [undefined, true as const]) {
          const h = host({ [name]: ['93.184.216.34'], [`${name}.`]: ['93.184.216.34'] }, farEnd)
          expect(await refusal(`https://${name}${dots}/x`, h, HTTPS), `${name}${dots}${farEnd === true ? ' through a tunnel' : ''}`).toMatch(/not a public name/)
          expect(h.asked, `${name}${dots}`).toEqual([])
        }
      }
    }
  })

  it('is let through where the policy allows a host on this computer, however many root dots it has', async () => {
    const open = { ...HTTP, allowLoopback: true }
    for (const url of ['http://localhost../x', 'http://localhost.../x', 'http://app.localhost../x']) {
      const h = host({})
      expect(await checkUrl(url, h, open), url).toEqual({ ok: true, addresses: ['127.0.0.1'] })
      expect(namesItsAddress(url, open), url).toBe(true)
      expect(namesItsAddress(url, {}), url).toBe(false)
      expect(h.asked, url).toEqual([])
    }
  })
})

describe('checkUrl, a name under a domain found for a proxy', () => {
  beforeEach(() => { routeFound('tunnelled') })

  it('is refused without resolving it, under either scheme, on the far end of the tunnel and where loopback is allowed, in words that name the domain and say where it opens', async () => {
    const dns = { 'abc.tunnelled': ['93.184.216.34'] }
    for (const [url, policy, farEnd] of [['https://abc.tunnelled/x', HTTPS, undefined], ['https://ABC.tunnelled./x', HTTPS, undefined], ['http://abc.tunnelled/x', HTTP, undefined], ['https://abc.tunnelled/x', HTTPS, true as const], ['http://abc.tunnelled/x', { ...HTTP, allowLoopback: true }, undefined], ['https://a.b.tunnelled../x', HTTPS, undefined], ['https://abc.tunnelled\u3002/x', HTTPS, undefined]] as const) {
      const h = host(dns, farEnd)
      const why = await refusal(url, h, policy)
      expect(why, url).toMatch(/under \.tunnelled, a domain found for a proxy/)
      expect(why, url).toMatch(/opens only through the proxy it was found for/)
      expect(h.asked, url).toEqual([])
    }
  })

  it('leaves a name under no found domain to the checks it always had, and an address alone', async () => {
    expect(await checkUrl('https://site.example/x', host(), HTTPS)).toMatchObject({ ok: true })
    expect(await checkUrl('https://93.184.216.34/x', host(), HTTPS)).toMatchObject({ ok: true })
    expect(await checkUrl('https://abc.tunnelled.example/x', host({ 'abc.tunnelled.example': ['93.184.216.34'] }), HTTPS)).toMatchObject({ ok: true })
  })

  it('is refused with the found domain\'s own words while the domain is switched off, which puts it on the integration path', async () => {
    NAME_ROUTER.setPaths({ integration: ['eth', 'tunnelled'], engine: [], other: 'engine', found: ['tunnelled'] })
    expect(await refusal('https://abc.tunnelled/x', host(), HTTPS)).toMatch(/a domain found for a proxy/)
  })

  it('is no refusal at all while this process was told of no found domain', async () => {
    routeNothing()
    expect(await checkUrl('https://abc.tunnelled/x', host({ 'abc.tunnelled': ['93.184.216.34'] }), HTTPS)).toMatchObject({ ok: true })
  })
})

describe('namesItsAddress', () => {
  it('is true for an IP address, however it is written, and false for any name', () => {
    for (const url of ['http://93.184.216.34/', 'http://[2606:2800:220:1::1]/', 'http://93.184.216.34./', 'http://0x5db8d822/']) expect(namesItsAddress(url, {}), url).toBe(true)
    for (const url of ['http://site.example/', 'http://192-168-1-1.nip.io/', 'http://localhost/', 'http://a.localhost/', 'not a url']) expect(namesItsAddress(url, {}), url).toBe(false)
  })

  it('counts a host on this computer only where the policy allows one', () => {
    expect(namesItsAddress('http://localhost:8080/', { allowLoopback: true })).toBe(true)
    expect(namesItsAddress('http://app.localhost/', { allowLoopback: true })).toBe(true)
    expect(namesItsAddress('http://site.example/', { allowLoopback: true })).toBe(false)
  })
})

describe('a host on the integration path, in any spelling', () => {
  beforeEach(() => { NAME_ROUTER.setPaths({ integration: ['eth', 'orv'], engine: [], other: 'engine' }) })
  afterEach(() => { NAME_ROUTER.setPaths({ integration: [], engine: [], other: 'engine' }) })

  it('is fenced before any resolver is asked, with any number of root dots and with an empty label, whether this computer or a tunnel\'s far end would look it up', async () => {
    const dns = { 'vitalik.eth': ['93.184.216.34'], 'bafy.ipfs.orivon': ['93.184.216.34'], 'id.orv': ['93.184.216.34'] }
    for (const name of ['vitalik.eth', 'bafy.ipfs.orivon', 'id.orv', 'a..eth', 'a..id.orv']) {
      for (const dots of ['', '.', '..', '...', '....', '..x', '..x.']) {
        for (const farEnd of [undefined, true as const]) {
          const h = host(dns, farEnd)
          expect(await refusal(`https://${name}${dots}/x`, h, HTTPS), `${name}${dots}${farEnd === true ? ' through a tunnel' : ''}`).toMatch(/not a public name/)
          expect(h.asked, `${name}${dots}`).toEqual([])
        }
      }
    }
  })

  it('is fenced under an http policy as well, which the record servers of a name use', async () => {
    for (const url of ['http://vitalik.eth../x', 'http://vitalik.eth.../x', 'http://VITALIK.ETH./x']) {
      const h = host({})
      expect(await refusal(url, h, HTTP), url).toMatch(/not a public name/)
      expect(h.asked).toEqual([])
    }
  })

  it('leaves a host that only holds a suffix, and the public names with dots, to the checks every name gets', async () => {
    for (const url of ['https://eth.example.com./x', 'https://vitalik.eth.example.com/x', 'https://site.example./x', 'https://orv.example/x']) {
      expect(await checkUrl(url, host({ 'eth.example.com': ['93.184.216.34'], 'vitalik.eth.example.com': ['93.184.216.34'], 'site.example': ['93.184.216.34'], 'orv.example': ['93.184.216.34'] }), HTTPS), url).toMatchObject({ ok: true })
    }
  })
})

describe('a name under a top-level domain on the integration path of the table the host holds', () => {
  afterEach(() => { NAME_ROUTER.setPaths({ integration: [], engine: [], other: 'engine' }) })

  it('is fenced without being resolved from the moment main sends its path, with no claim and no launch mapping, and is an ordinary name on the engine path', async () => {
    const h = host({ 'id.ox': ['93.184.216.34'] })
    expect(await checkUrl('https://id.ox/', h, HTTPS), 'on the engine path it is any other name').toMatchObject({ ok: true })
    NAME_ROUTER.setPaths({ integration: ['ox'], engine: [], other: 'engine' })
    h.asked.length = 0
    expect(await refusal('https://id.ox/x', h, HTTPS)).toMatch(/not a public name/)
    expect(await refusal('https://sub.id.ox./x', h, HTTPS)).toMatch(/not a public name/)
    expect(await refusal('https://id.ox/x', host({}, true), HTTPS), 'nor is a tunnel\'s far end').toMatch(/not a public name/)
    expect(h.asked, 'no resolver is asked about it').toEqual([])
    NAME_ROUTER.setPaths({ integration: [], engine: ['ox'], other: 'engine' })
    expect(await checkUrl('https://id.ox/x', h, HTTPS)).toMatchObject({ ok: true })
  })
})

describe('an internet name a resolver above the engine decides', () => {
  beforeEach(() => { NAME_ROUTER.setPaths({ integration: ['eth'], engine: [], other: 'integration' }) })
  afterEach(() => { NAME_ROUTER.setPaths({ integration: [], engine: [], other: 'engine' }) })

  it('is allowed by name, resolved by no one here, where a front carries the request', async () => {
    const h = host()
    expect(await checkUrl('https://site.example.com/x', { ...h, frontCarries: () => true }, HTTPS)).toEqual({ ok: true, addresses: [], byFront: true })
    expect(await checkUrl('http://site.example.com/x', { ...h, frontCarries: () => true }, HTTP)).toMatchObject({ ok: true, byFront: true })
    expect(h.asked).toEqual([])
  })

  it('is refused where no front carries the request', async () => {
    expect(await refusal('https://site.example.com/', host(), HTTPS)).toBe('site.example.com is not a public name')
    expect(await refusal('https://site.example.com/', { ...host(), frontCarries: () => false }, HTTPS)).toBe('site.example.com is not a public name')
  })

  it('leaves the names of the browser\'s own refused, front or none', async () => {
    for (const url of ['https://vitalik.eth/', 'https://abc.ipfs.orivon/', 'https://localhost/', 'https://printer.local/']) {
      expect(await refusal(url, { ...host(), frontCarries: () => true }, HTTPS), url).toContain('is not a public')
    }
  })
})
