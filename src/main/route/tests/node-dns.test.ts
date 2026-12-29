import { describe, expect, it, vi } from 'vitest'
import type { LookupAddress } from '../../../contracts/index.js'
import { MAX_CACHED_NAMES, MAX_TTL_SECONDS, MIN_TTL_SECONDS, NEGATIVE_TTL_SECONDS, createNodeLookup } from '../node-dns.js'
import { QUERY_TIMEOUT_MS } from '../names-over-https.js'
import { ROUTED_QUERY_TIMEOUT_MS } from '../node-route.js'

const CLOUDFLARE = 'https://cloudflare-dns.com/dns-query'
const GOOGLE = 'https://dns.google/resolve'
const ENDPOINTS = [CLOUDFLARE, GOOGLE]

type Records = Record<string, { A?: Array<[string, number]>, AAAA?: Array<[string, number]>, status?: number }>

function dnsJson (name: string, type: 'A' | 'AAAA', records: Records): Response {
  const entry = records[name]
  const code = type === 'A' ? 1 : 28
  const status = entry?.status ?? (entry === undefined ? 3 : 0)
  const answer = (entry?.[type] ?? []).map(([data, TTL]) => ({ name, type: code, TTL, data }))
  return new Response(JSON.stringify({ Status: status, ...(answer.length > 0 ? { Answer: answer } : {}) }), { headers: { 'content-type': 'application/dns-json' } })
}

interface Harness {
  readonly lookup: (hostname: string) => Promise<readonly LookupAddress[]>
  readonly requests: string[]
  clock: { now: number }
  readonly down: Set<string>
  /** Record types whose query fails at every endpoint. */
  readonly failing: Set<'A' | 'AAAA'>
}

function harness (records: Records, endpoints: readonly string[] = ENDPOINTS): Harness {
  const requests: string[] = []
  const clock = { now: 1_000_000 }
  const down = new Set<string>()
  const failing = new Set<'A' | 'AAAA'>()
  const fetch = async (url: string): Promise<Response> => {
    requests.push(url)
    const parsed = new URL(url)
    if (down.has(parsed.origin)) throw new Error('connect ECONNREFUSED')
    const type = parsed.searchParams.get('type') as 'A' | 'AAAA'
    if (failing.has(type)) throw new Error('timed out')
    return dnsJson(parsed.searchParams.get('name') ?? '', type, records)
  }
  const lookup = createNodeLookup({ endpoints, fetch, now: () => clock.now })
  return { lookup, requests, clock, down, failing }
}

const UNANSWERED = /no DNS-over-HTTPS resolver answered/

describe('createNodeLookup', () => {
  it('answers from DNS-over-HTTPS, asking for A and AAAA', async () => {
    const { lookup, requests } = harness({ 'svc.example': { A: [['104.18.1.1', 60]], AAAA: [['2606:4700::1', 60]] } })
    expect(await lookup('svc.example')).toEqual([{ address: '104.18.1.1', family: 'IPv4' }, { address: '2606:4700::1', family: 'IPv6' }])
    expect(requests.map((url) => new URL(url).searchParams.get('type')).sort()).toEqual(['A', 'AAAA'])
  })

  it('answers with the IPv6 addresses alone when a name has no A record', async () => {
    const { lookup } = harness({ 'six.example': { AAAA: [['2606:4700::2', 30]] } })
    expect(await lookup('six.example')).toEqual([{ address: '2606:4700::2', family: 'IPv6' }])
  })

  it('asks the next endpoint when the first cannot answer', async () => {
    const { lookup, requests, down } = harness({ 'svc.example': { A: [['104.18.1.1', 60]] } })
    down.add('https://cloudflare-dns.com')
    expect(await lookup('svc.example')).toEqual([{ address: '104.18.1.1', family: 'IPv4' }])
    expect(requests.some((url) => url.startsWith(GOOGLE))).toBe(true)
  })

  it('treats NXDOMAIN as the answer, not as a failure', async () => {
    const { lookup } = harness({})
    expect(await lookup('gone.example')).toEqual([])
  })

  it('leaves a name unresolved when A fails everywhere and AAAA says the name has none', async () => {
    const { lookup, failing } = harness({ 'v4.example': { A: [['104.18.1.1', 60]] } })
    failing.add('A')
    await expect(lookup('v4.example')).rejects.toThrow(UNANSWERED)
  })

  it('never keeps a failure: once DoH is asked again the real answer is used, at once', async () => {
    const { lookup, failing } = harness({ 'v4.example': { A: [['104.18.1.1', 60]] } })
    failing.add('A')
    await expect(lookup('v4.example')).rejects.toThrow(UNANSWERED)
    failing.clear()
    expect(await lookup('v4.example')).toEqual([{ address: '104.18.1.1', family: 'IPv4' }])
  })

  it('uses what one family answered while the other failed, and keeps none of it', async () => {
    const { lookup, requests, failing } = harness({ 'dual.example': { A: [['104.18.1.1', 60]], AAAA: [['2606:4700::1', 60]] } })
    failing.add('A')
    expect(await lookup('dual.example')).toEqual([{ address: '2606:4700::1', family: 'IPv6' }])
    failing.clear()
    const before = requests.length
    expect(await lookup('dual.example')).toEqual([{ address: '104.18.1.1', family: 'IPv4' }, { address: '2606:4700::1', family: 'IPv6' }])
    expect(requests.length).toBeGreaterThan(before)
  })

  it('remembers a name both families answered with no records for a short while only', async () => {
    const { lookup, requests, clock } = harness({ 'none.example': { status: 0 } })
    expect(await lookup('none.example')).toEqual([])
    const first = requests.length
    clock.now += 1000 * (NEGATIVE_TTL_SECONDS - 1)
    expect(await lookup('none.example')).toEqual([])
    expect(requests).toHaveLength(first)
    clock.now += 2000
    expect(await lookup('none.example')).toEqual([])
    expect(requests.length).toBeGreaterThan(first)
  })

  it('remembers NXDOMAIN for a short while only', async () => {
    const { lookup, requests, clock } = harness({})
    expect(await lookup('gone.example')).toEqual([])
    const first = requests.length
    clock.now += 1000 * (NEGATIVE_TTL_SECONDS - 1)
    await lookup('gone.example')
    expect(requests).toHaveLength(first)
    clock.now += 2000
    await lookup('gone.example')
    expect(requests.length).toBeGreaterThan(first)
  })

  it('leaves a name unresolved when every endpoint fails, and asks the endpoints again for the next name', async () => {
    const { lookup, requests, down } = harness({ 'a.example': { A: [['104.18.1.1', 60]] }, 'b.example': { A: [['104.18.1.2', 60]] } })
    down.add('https://cloudflare-dns.com')
    down.add('https://dns.google')
    await expect(lookup('a.example')).rejects.toThrow(UNANSWERED)
    const spent = requests.length
    await expect(lookup('b.example')).rejects.toThrow(UNANSWERED)
    expect(requests.length).toBeGreaterThan(spent)
    down.clear()
    expect(await lookup('b.example')).toEqual([{ address: '104.18.1.2', family: 'IPv4' }])
  })

  it('leaves a name unresolved when a provider answers with an error status, and asks DoH for the next name', async () => {
    const { lookup, requests } = harness({ 'bad.example': { status: 2 }, 'svc.example': { A: [['104.18.1.1', 60]] } })
    await expect(lookup('bad.example')).rejects.toThrow(UNANSWERED)
    const before = requests.length
    expect(await lookup('svc.example')).toEqual([{ address: '104.18.1.1', family: 'IPv4' }])
    expect(requests.length).toBeGreaterThan(before)
  })

  it.each([
    ['SERVFAIL', 2],
    ['REFUSED', 5],
    ['FORMERR', 1],
    ['NOTIMP', 4]
  ])('treats %s for one name as that name failing, not the providers', async (_label, status) => {
    const { lookup, requests } = harness({ 'peer.example': { status }, 'svc.example': { A: [['104.18.1.1', 60]] } })
    await expect(lookup('peer.example')).rejects.toThrow(UNANSWERED)
    const before = requests.length
    expect(await lookup('svc.example')).toEqual([{ address: '104.18.1.1', family: 'IPv4' }])
    expect(requests.length).toBeGreaterThan(before)
  })

  it.each([
    ['a non-2xx status', async () => new Response('busy', { status: 503 })],
    ['a malformed body', async () => new Response('<html>', { status: 200 })],
    ['a timeout', async () => { throw new DOMException('timed out', 'TimeoutError') }]
  ])('leaves every name unresolved while the endpoints fail with %s, and asks them again for each', async (_label, answer) => {
    const requests: string[] = []
    const lookup = createNodeLookup({ endpoints: ENDPOINTS, fetch: async (url) => { requests.push(url); return await answer() } })
    await expect(lookup('a.example')).rejects.toThrow(UNANSWERED)
    const spent = requests.length
    await expect(lookup('b.example')).rejects.toThrow(UNANSWERED)
    expect(requests.length).toBeGreaterThan(spent)
  })

  // A request to an endpoint can start by asking this computer's system for an address (the proxy's own name), which a
  // dead first server holds for glibc's 5 seconds before the next one is asked.
  it('gives an endpoint longer than a dead first resolver takes to be passed over', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    try {
      const { lookup } = harness({ 'svc.example': { A: [['104.18.1.1', 60]] } })
      await lookup('svc.example')
      expect(Math.min(...timeout.mock.calls.map(([ms]) => ms))).toBeGreaterThanOrEqual(7_000)
    } finally {
      timeout.mockRestore()
    }
  })

  it.each([['the system\'s proxy', QUERY_TIMEOUT_MS], ['a tunnel', ROUTED_QUERY_TIMEOUT_MS]])('gives an endpoint as long through %s', (_way, ms) => {
    expect(ms).toBeGreaterThanOrEqual(7_000)
  })

  it('keeps an answer for its TTL, clamped, and asks again after', async () => {
    const { lookup, requests, clock } = harness({ 'short.example': { A: [['104.18.1.1', 1]] }, 'long.example': { A: [['104.18.1.2', 86_400]] } })
    await lookup('short.example')
    await lookup('long.example')
    const first = requests.length
    clock.now += 1000 * (MIN_TTL_SECONDS - 1)
    await lookup('short.example')
    expect(requests).toHaveLength(first)
    clock.now += 2000
    await lookup('short.example')
    expect(requests.length).toBeGreaterThan(first)
    const second = requests.length
    clock.now += 1000 * (MAX_TTL_SECONDS - MIN_TTL_SECONDS)
    await lookup('long.example')
    expect(requests.length).toBeGreaterThan(second)
  })

  it('shares one query between concurrent lookups of a name, whatever its case', async () => {
    const { lookup, requests } = harness({ 'svc.example': { A: [['104.18.1.1', 60]] } })
    await Promise.all([lookup('svc.example'), lookup('SVC.example'), lookup('svc.example')])
    expect(requests).toHaveLength(2)
  })

  it('remembers a bounded number of names', async () => {
    const records: Records = {}
    for (let i = 0; i <= MAX_CACHED_NAMES; i += 1) records[`n${String(i)}.example`] = { A: [['104.18.1.1', 300]] }
    const { lookup, requests } = harness(records)
    for (let i = 0; i <= MAX_CACHED_NAMES; i += 1) await lookup(`n${String(i)}.example`)
    const before = requests.length
    await lookup('n0.example')
    expect(requests.length).toBeGreaterThan(before)
  })

  it('reaches only the configured DNS-over-HTTPS origins', async () => {
    const { lookup, requests } = harness({ 'svc.example': { A: [['104.18.1.1', 60]] } })
    await lookup('svc.example')
    expect(new Set(requests.map((url) => new URL(url).origin))).toEqual(new Set(['https://cloudflare-dns.com']))
  })

  it('does not follow a redirect to another origin', async () => {
    const requests: string[] = []
    const lookup = createNodeLookup({
      endpoints: [CLOUDFLARE],
      fetch: async (url) => {
        requests.push(url)
        return new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/dns' } })
      }
    })
    await expect(lookup('svc.example')).rejects.toThrow(UNANSWERED)
    expect(requests.every((url) => url.startsWith(CLOUDFLARE))).toBe(true)
  })

  it('cannot be made with no endpoint at all', () => {
    expect(() => createNodeLookup({ endpoints: [], fetch: async () => await Promise.reject(new Error('never')) })).toThrow(/needs DNS-over-HTTPS endpoints/)
  })
})

describe('a lookup that runs through a tunnel', () => {
  const answering = (down: boolean): ReturnType<typeof createNodeLookup> => createNodeLookup({
    endpoints: [CLOUDFLARE],
    fetch: async (url) => {
      if (down) throw new Error('connect ECONNREFUSED')
      const parsed = new URL(url)
      return dnsJson(parsed.searchParams.get('name') ?? '', parsed.searchParams.get('type') as 'A' | 'AAAA', { 'peer.test': { A: [['93.184.216.34', 60]] } })
    }
  })

  it('resolves from the endpoints, and stays unresolved when none answers, with no pause that would send the next name anywhere else', async () => {
    expect((await answering(false)('peer.test')).map((answer) => answer.address)).toEqual(['93.184.216.34'])
    const lookup = answering(true)
    await expect(lookup('peer.test')).rejects.toThrow(UNANSWERED)
    await expect(lookup('other.test')).rejects.toThrow(UNANSWERED)
  })
})
