import { afterEach, describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../builtin.js'
import { installedNamesDescriptor } from '../../installed-names.js'
import { NAME_ROUTER } from '../../name-router.js'
import { checkUrl, namesItsAddress } from '../url-fence.js'
import type { FenceHost } from '../url-fence.js'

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

describe('checkUrl, an onion name', () => {
  it('is refused without resolving it, under either scheme, on the far end of the tunnel and where loopback is allowed', async () => {
    const dns = { 'abc.onion': ['93.184.216.34'] }
    for (const [url, policy, farEnd] of [['https://abc.onion/x', HTTPS, undefined], ['https://ABC.onion./x', HTTPS, undefined], ['http://abc.onion/x', HTTP, undefined], ['https://abc.onion/x', HTTPS, true as const], ['http://abc.onion/x', { ...HTTP, allowLoopback: true }, undefined]] as const) {
      const h = host(dns, farEnd)
      expect(await refusal(url, h, policy), url).toMatch(/is an onion address/)
      expect(h.asked, url).toEqual([])
    }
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

describe('a name under a namespace an installed resolver claims', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimNamespaces(undefined) })

  it('is fenced like a protocol host, without being resolved, whether or not Chromium was told to send it to the verifier', async () => {
    const h = host({ 'id.orv': ['93.184.216.34'] })
    expect(await checkUrl('https://id.orv/', h, HTTPS), 'before the claim it is any other name').toMatchObject({ ok: true })
    BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor(['.orv']))
    h.asked.length = 0
    expect(await refusal('https://id.orv/x', h, HTTPS)).toMatch(/not a public name/)
    expect(await refusal('https://sub.id.orv./x', h, HTTPS)).toMatch(/not a public name/)
    expect(h.asked, 'no resolver is asked about it').toEqual([])
    expect(await refusal('https://id.orv/x', host({}, true), HTTPS), 'nor is a tunnel\'s far end').toMatch(/not a public name/)
  })

  it('lets a name through again once its namespace is released, and never fences a public site', async () => {
    BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor(['.orv']))
    expect(await checkUrl('https://site.example/x', host(), HTTPS)).toMatchObject({ ok: true })
    BUILTIN_ADDRESSES.claimNamespaces(undefined)
    expect(await checkUrl('https://id.orv/x', host({ 'id.orv': ['93.184.216.34'] }), HTTPS)).toMatchObject({ ok: true })
  })
})

describe('a host the verifier serves or is to serve, in any spelling', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimNamespaces(undefined) })

  it('is fenced before any resolver is asked, with any number of root dots and with an empty label, whether this computer or a tunnel\'s far end would look it up', async () => {
    BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor(['.orv']))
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
    BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor(['.orv']))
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
