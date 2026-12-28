import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EgressRefused, allowlisted, guardedCcipRequest, isInternetHost } from '../egress.js'
import { unlessProxied } from '../proxy-asker.js'
import { RedirectRefused } from '../../gateways/gateways.js'
import type { CcipDeps, WebFetch } from '../egress.js'
import type { DirectFetch } from '../direct-fetch.js'
import { routeDomains, routeFound, routeNothing } from '../../tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const SENDER = '0xABCDEF0000000000000000000000000000000001'
const DATA = '0x1234'

function recording (answer: (url: string, init: RequestInit | undefined) => Response): WebFetch & { calls: Array<{ url: string, init: RequestInit | undefined }> } {
  const calls: Array<{ url: string, init: RequestInit | undefined }> = []
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    return answer(url, init)
  }
  return Object.assign(fetch, { calls })
}

/** A `DirectFetch` stand-in: records the address(es) it was pinned to
 * dialling, alongside the url and init `recording` above captures, so a
 * test can check the CCIP path never hands a bare hostname past the check. */
function recordingDirect (answer: (url: string, init: RequestInit | undefined) => Response): DirectFetch & { calls: Array<{ url: string, init: RequestInit | undefined, addresses: readonly string[] }> } {
  const calls: Array<{ url: string, init: RequestInit | undefined, addresses: readonly string[] }> = []
  const fetch = async (url: string, init: RequestInit | undefined, addresses: readonly string[]): Promise<Response> => {
    calls.push({ url, init, addresses })
    return answer(url, init)
  }
  return Object.assign(fetch, { calls })
}

const NO_DIRECT_FETCH: DirectFetch = async () => { throw new Error('directFetch must not be called when a proxy is configured (direct: false)') }
const NO_FETCH: WebFetch = async () => { throw new Error('fetch must not be called when no proxy is configured (direct: true)') }

/** `direct: true` -- no proxy configured, the pinned dial is used. */
function deps (directFetch: DirectFetch, dns: Record<string, string[]> = { 'gateway.example': ['93.184.216.34'] }): CcipDeps {
  return { directFetch, fetch: NO_FETCH, resolveHost: async (host) => dns[host] ?? [], direct: true }
}

/** `direct: false` -- a proxy is configured, so the ordinary hostname fetch is used instead. */
function proxiedDeps (fetch: WebFetch, dns: Record<string, string[]> = { 'gateway.example': ['93.184.216.34'] }): CcipDeps {
  return { directFetch: NO_DIRECT_FETCH, fetch, resolveHost: async (host) => dns[host] ?? [], direct: false }
}

const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

describe('allowlisted', () => {
  it('reaches a listed origin, asking for a redirect as a response and never following it', async () => {
    const inner = recording(() => new Response('ok'))
    await allowlisted(['https://rpc.example/'], inner, 'the light client')('https://rpc.example/v1', { method: 'POST' })
    expect(inner.calls[0]?.init).toMatchObject({ method: 'POST', redirect: 'manual' })
  })

  it('throws RedirectRefused for an answer that is a redirect', async () => {
    const inner = recording(() => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/forbidden' } }))
    const fetch = allowlisted(['https://rpc.example'], inner, 'the light client')
    await expect(fetch('https://rpc.example/chunks/aa')).rejects.toBeInstanceOf(RedirectRefused)
    expect(inner.calls).toHaveLength(1)
  })

  it('maps the error Electron raises for a refused redirect to RedirectRefused, and nothing else', async () => {
    const refuses = allowlisted(['https://rpc.example'], async () => { throw new Error('Redirect was cancelled') }, 'the light client')
    await expect(refuses('https://rpc.example/chunks/aa')).rejects.toBeInstanceOf(RedirectRefused)
    const other = allowlisted(['https://rpc.example'], async () => { throw new Error('net::ERR_CONNECTION_REFUSED') }, 'the light client')
    await expect(other('https://rpc.example/chunks/aa')).rejects.not.toBeInstanceOf(RedirectRefused)
    await expect(other('https://rpc.example/chunks/aa')).rejects.toThrow('ERR_CONNECTION_REFUSED')
  })

  it('throws for any other origin, before any request', async () => {
    const inner = recording(() => new Response('ok'))
    const fetch = allowlisted(['https://rpc.example'], inner, 'the light client')
    await expect(fetch('https://raw.githubusercontent.com/ethpandaops/x')).rejects.toBeInstanceOf(EgressRefused)
    await expect(fetch('http://rpc.example/')).rejects.toBeInstanceOf(EgressRefused)
    await expect(fetch('https://rpc.example:8443/')).rejects.toBeInstanceOf(EgressRefused)
    expect(inner.calls).toEqual([])
  })
})

describe('guardedCcipRequest', () => {
  it('GETs a URL template carrying {data}, with the sender lowercased', async () => {
    const fetch = recordingDirect(() => json({ data: '0xfeed' }))
    const result = await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/{sender}/{data}.json'] }, deps(fetch))
    expect(result).toBe('0xfeed')
    expect(fetch.calls[0]?.url).toBe(`https://gateway.example/${SENDER.toLowerCase()}/${DATA}.json`)
    expect(fetch.calls[0]?.init?.method).toBe('GET')
  })

  it('POSTs the data and sender to a URL without {data}', async () => {
    const fetch = recordingDirect(() => json({ data: '0xfeed' }))
    await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/lookup'] }, deps(fetch))
    expect(fetch.calls[0]?.init?.method).toBe('POST')
    expect(JSON.parse(String(fetch.calls[0]?.init?.body))).toEqual({ data: DATA, sender: SENDER })
  })

  it('dials the address it already resolved, never a bare hostname a second lookup could rebind', async () => {
    const dns = { 'gateway.example': ['93.184.216.34'] }
    const fetch = recordingDirect(() => json({ data: '0xfeed' }))
    await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/{data}'] }, deps(fetch, dns))
    // Whatever a SECOND lookup of gateway.example might answer (a rebinding
    // resolver, say, with loopback on its second reply) is irrelevant: the
    // dial is pinned to what resolveHost already checked, once.
    expect(fetch.calls[0]?.addresses).toEqual(['93.184.216.34'])
  })

  it('refuses http, loopback, private ranges and a name that resolves to one, without requesting', async () => {
    const fetch = recordingDirect(() => json({ data: '0xfeed' }))
    const dns = { 'rebind.example': ['93.184.216.34', '127.0.0.1'], 'lan.example': ['192.168.1.10'] }
    for (const url of ['http://gateway.example/{data}', 'https://127.0.0.1/{data}', 'https://[::1]/{data}', 'https://10.0.0.1/{data}', 'https://169.254.169.254/{data}', 'https://rebind.example/{data}', 'https://lan.example/{data}', 'https://localhost/{data}', 'https://other.eth/{data}', 'https://other.eth./{data}', 'https://user:pw@gateway.example/{data}']) {
      await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: [url] }, deps(fetch, dns))).rejects.toThrow(/no offchain gateway answered/)
    }
    expect(fetch.calls).toEqual([])
  })

  it('refuses a name under a domain found for a proxy without resolving it', async () => {
    routeFound('tunnelled')
    const fetch = recordingDirect(() => json({ data: '0xfeed' }))
    const asked: string[] = []
    const resolving: CcipDeps = { directFetch: fetch, fetch: NO_FETCH, resolveHost: async (host) => { asked.push(host); return ['93.184.216.34'] }, direct: true }
    await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://abc.tunnelled/{data}'] }, resolving)).rejects.toThrow(/no offchain gateway answered/)
    expect(asked).toEqual([])
    expect(fetch.calls).toEqual([])
  })

  it('refuses the root-dot spelling of a name a protocol serves without resolving it, as it refuses the name', async () => {
    const fetch = recordingDirect(() => json({ data: '0xfeed' }))
    const asked: string[] = []
    const resolving: CcipDeps = { directFetch: fetch, fetch: NO_FETCH, resolveHost: async (host) => { asked.push(host); return ['93.184.216.34'] }, direct: true }
    for (const url of ['https://vitalik.eth./{data}', 'https://VITALIK.ETH./{data}', 'https://bafy.ipfs.orivon./{data}', 'https://vitalik.eth../{data}', 'https://localhost./{data}', 'https://x.localhost./{data}']) {
      await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: [url] }, resolving), url).rejects.toThrow(/no offchain gateway answered/)
    }
    expect(asked).toEqual([])
    expect(fetch.calls).toEqual([])
  })

  it('refuses any port but 443, before resolving or requesting', async () => {
    const fetch = recordingDirect(() => json({ data: '0xfeed' }))
    await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://93.184.216.34:6379/{data}'] }, deps(fetch))).rejects.toThrow(/no offchain gateway answered/)
    expect(fetch.calls).toEqual([])
  })

  it('follows a redirect within the same origin, and refuses one to another', async () => {
    const same = recordingDirect((url) => url.endsWith('/a') ? new Response(null, { status: 302, headers: { location: '/b' } }) : json({ data: '0xbeef' }))
    expect(await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/a'] }, deps(same))).toBe('0xbeef')
    const away = recordingDirect(() => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/x' } }))
    await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/a'] }, deps(away))).rejects.toThrow(/another origin/)
    expect(away.calls).toHaveLength(1)
  })

  it('refuses an answer that is not hex, or too large, and tries the next URL', async () => {
    const fetch = recordingDirect((url) => url.includes('first') ? new Response('<html>') : json({ data: '0xabcd' }))
    expect(await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/first', 'https://gateway.example/second'] }, deps(fetch))).toBe('0xabcd')
    const big = recordingDirect(() => new Response('0x' + 'ab'.repeat(1024)))
    await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/x'] }, deps(big), { maxResponseBytes: 100, timeoutMs: 1000 })).rejects.toThrow(/no offchain gateway answered/)
  })

  it('reports every URL that failed', async () => {
    const fetch = recordingDirect(() => new Response('down', { status: 503 }))
    await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/a', 'http://gateway.example/b'] }, deps(fetch))).rejects.toThrow(/503.*only https/)
  })

  it('throws a refusal when the fence refused every URL, and a plain error when a gateway merely failed', async () => {
    const fetch = recordingDirect(() => new Response('down', { status: 503 }))
    await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['http://gateway.example/a', 'https://127.0.0.1/b'] }, deps(fetch))).rejects.toBeInstanceOf(EgressRefused)
    const mixed = guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/a', 'http://gateway.example/b'] }, deps(fetch))
    await expect(mixed).rejects.toThrow(/no offchain gateway answered/)
    await expect(mixed).rejects.not.toBeInstanceOf(EgressRefused)
  })
})

// A proxy rule can answer for one host and not another.
describe('guardedCcipRequest, with a proxy for this host alone', () => {
  it('fetches it over the ordinary path, and dials a host no proxy applies to', async () => {
    const through = recording(() => json({ data: '0xfeed' }))
    const direct = async (url: string): Promise<boolean> => new URL(url).hostname !== 'gateway.example'
    const behind: CcipDeps = { ...deps(NO_DIRECT_FETCH), fetch: through, directFetch: unlessProxied(NO_DIRECT_FETCH, through, direct) }
    expect(await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/{data}'] }, behind)).toBe('0xfeed')
    expect(through.calls).toHaveLength(1)
    const dialled = recordingDirect(() => json({ data: '0xbeef' }))
    const open: CcipDeps = { ...deps(dialled, { 'other.example': ['93.184.216.34'] }), directFetch: unlessProxied(dialled, through, direct) }
    expect(await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://other.example/{data}'] }, open)).toBe('0xbeef')
  })
})

// T20: a configured proxy must keep doing the resolving, never be gone
// around for CCIP-Read alone -- `direct: false` is the snapshot main takes
// when it found one in front of the default session.
describe('guardedCcipRequest, with a proxy configured (direct: false)', () => {
  it('fetches by hostname, over the ordinary path, never the pinned one', async () => {
    const fetch = recording(() => json({ data: '0xfeed' }))
    const result = await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/{sender}/{data}.json'] }, proxiedDeps(fetch))
    expect(result).toBe('0xfeed')
    expect(fetch.calls[0]?.url).toBe(`https://gateway.example/${SENDER.toLowerCase()}/${DATA}.json`)
    expect(fetch.calls[0]?.init).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' })
  })

  it('POSTs with the same body, credentials still omitted', async () => {
    const fetch = recording(() => json({ data: '0xfeed' }))
    await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/lookup'] }, proxiedDeps(fetch))
    expect(fetch.calls[0]?.init).toMatchObject({ method: 'POST', redirect: 'manual', credentials: 'omit' })
    expect(JSON.parse(String(fetch.calls[0]?.init?.body))).toEqual({ data: DATA, sender: SENDER })
  })

  it('still refuses http, a non-443 port, and a name that resolves to a private address, without fetching', async () => {
    const fetch = recording(() => json({ data: '0xfeed' }))
    const dns = { 'rebind.example': ['93.184.216.34', '127.0.0.1'] }
    for (const url of ['http://gateway.example/{data}', 'https://93.184.216.34:6379/{data}', 'https://rebind.example/{data}']) {
      await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: [url] }, proxiedDeps(fetch, dns))).rejects.toThrow(/no offchain gateway answered/)
    }
    expect(fetch.calls).toEqual([])
  })

  it('refuses the root-dot spelling of a name a protocol serves, which the proxy would otherwise be asked to carry', async () => {
    const fetch = recording(() => json({ data: '0xfeed' }))
    const dns = { 'vitalik.eth.': ['93.184.216.34'], 'bafy.ipfs.orivon.': ['93.184.216.34'] }
    for (const url of ['https://vitalik.eth./{data}', 'https://bafy.ipfs.orivon./{data}']) {
      await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: [url] }, proxiedDeps(fetch, dns)), url).rejects.toThrow(/no offchain gateway answered/)
    }
    expect(fetch.calls).toEqual([])
  })

  it('still follows a same-origin redirect and refuses a cross-origin one', async () => {
    const same = recording((url) => url.endsWith('/a') ? new Response(null, { status: 302, headers: { location: '/b' } }) : json({ data: '0xbeef' }))
    expect(await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/a'] }, proxiedDeps(same))).toBe('0xbeef')
    const away = recording(() => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/x' } }))
    await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/a'] }, proxiedDeps(away))).rejects.toThrow(/another origin/)
  })
})

describe('guardedCcipRequest, through the tunnel (farEnd)', () => {
  const tunnelled = (fetch: WebFetch): CcipDeps => ({ directFetch: NO_DIRECT_FETCH, fetch, resolveHost: async () => { throw new Error('a name must not be resolved on this computer') }, direct: false, farEnd: true })

  it('fetches by hostname and resolves nothing here: the far end resolves the name', async () => {
    const fetch = recording(() => json({ data: '0xfeed' }))
    expect(await guardedCcipRequest({ data: DATA, sender: SENDER, urls: ['https://gateway.example/{sender}/{data}.json'] }, tunnelled(fetch))).toBe('0xfeed')
    expect(fetch.calls[0]?.url).toBe(`https://gateway.example/${SENDER.toLowerCase()}/${DATA}.json`)
  })

  it('still refuses http, a non-443 port, an address that is not public and a name of this computer, without fetching', async () => {
    const fetch = recording(() => json({ data: '0xfeed' }))
    for (const url of ['http://gateway.example/{data}', 'https://93.184.216.34:6379/{data}', 'https://127.0.0.1/{data}', 'https://localhost/{data}', 'https://x.localhost/{data}']) {
      await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: [url] }, tunnelled(fetch)), url).rejects.toThrow(/no offchain gateway answered/)
    }
    expect(fetch.calls).toEqual([])
  })

  it('refuses the root-dot spelling of a name a protocol serves, which the far end would resolve and so learn', async () => {
    const fetch = recording(() => json({ data: '0xfeed' }))
    for (const url of ['https://vitalik.eth./{data}', 'https://bafy.ipfs.orivon./{data}', 'https://vitalik.eth/{data}']) {
      await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: [url] }, tunnelled(fetch)), url).rejects.toThrow(/no offchain gateway answered/)
    }
    expect(fetch.calls).toEqual([])
  })

  it('refuses a name under a domain found for a proxy, which no resolver is asked about, here or at the far end', async () => {
    routeFound('tunnelled')
    const fetch = recording(() => json({ data: '0xfeed' }))
    for (const url of ['https://abc.tunnelled/{data}', 'https://ABC.tunnelled./{data}']) {
      await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: [url] }, tunnelled(fetch)), url).rejects.toThrow(/no offchain gateway answered/)
    }
    expect(fetch.calls).toEqual([])
  })

  it('refuses a name that only means something on a local network, which the far end would resolve on its own side', async () => {
    const fetch = recording(() => json({ data: '0xfeed' }))
    for (const url of ['https://router/{data}', 'https://nas.local/{data}', 'https://wiki.corp/{data}', 'https://printer.home.arpa/{data}', 'https://a.b.lan/{data}']) {
      await expect(guardedCcipRequest({ data: DATA, sender: SENDER, urls: [url] }, tunnelled(fetch)), url).rejects.toThrow(/no offchain gateway answered/)
    }
    expect(fetch.calls).toEqual([])
  })
})

describe('isInternetHost', () => {
  it('takes a public name and a public address literal', () => {
    for (const host of ['eth.drpc.org', 'mainnet.infura.io', '8.8.8.8', '[2606:4700:4700::1111]', '[::ffff:8.8.8.8]']) expect(isInternetHost(host), host).toBe(true)
  })

  it('refuses every spelling of this computer or a local network, and a name no public server answers to', () => {
    const refused = ['localhost', 'localhost.', 'foo.localhost', '127.0.0.1', '[::1]', '[::ffff:7f00:1]', '[::ffff:c0a8:114]', '192.168.1.20', '10.0.0.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '[fe80::1]', 'nas.local', 'printer.home.arpa', 'router', 'vitalik.eth', 'vitalik.eth.', 'eth.drpc.org.']
    for (const host of refused) expect(isInternetHost(host), host).toBe(false)
  })
})
