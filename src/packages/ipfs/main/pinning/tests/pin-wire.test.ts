import { describe, expect, it } from 'vitest'
import { canonicalCid } from '../../../../../protocols/ipfs/names.js'
import { createPinWire, madeByOrivon, MAX_ANSWER_BYTES, MAX_NAME, pinNameOf } from '../pin-wire.js'
import type { Fetch } from '../pin-wire.js'
import { HostedRefused } from '../../../../../main/route/hosted-road.js'

const TOKEN = 'tk_live_8f3a91c2d7e04b65a1f0'
const BASE = 'https://pins.example.test/psa'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
const ORIGIN = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja/p2p-circuit/p2p/12D3KooWRBhwfeP2Y4TCx1SvPqJGdfPpDGPZy1BnrrHKYCbPAYuR'

interface Seen { url: string, init: RequestInit }

function serving (respond: (seen: Seen) => Response | Promise<Response>): { fetch: Fetch, seen: Seen[] } {
  const seen: Seen[] = []
  return {
    seen,
    fetch: async (url, init = {}) => {
      seen.push({ url, init })
      return await respond({ url, init })
    }
  }
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const status = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ requestid: 'req-1', status: 'queued', created: '2026-11-07T00:00:00Z', pin: { cid: CID }, delegates: [], ...overrides })
const wireOf = (fetch: Fetch): ReturnType<typeof createPinWire> => createPinWire({ fetch, base: BASE, token: TOKEN })

describe('the token in what is sent', () => {
  it('goes in the Authorization header of every request and nowhere else', async () => {
    const { fetch, seen } = serving(({ url }) => url.includes('/pins/') ? new Response(null, { status: 202 }) : json(url.endsWith('/pins') ? status() : { count: 0, results: [] }, url.endsWith('/pins') ? 202 : 200))
    const wire = wireOf(fetch)
    await wire.check()
    await wire.find([CID])
    await wire.add(CID, [ORIGIN])
    await wire.remove('req-1')
    expect(seen).toHaveLength(4)
    for (const { url, init } of seen) {
      expect(url).not.toContain(TOKEN)
      expect(url).not.toContain(encodeURIComponent(TOKEN))
      expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
      expect(String(init.body ?? '')).not.toContain(TOKEN)
      expect(init.redirect ?? 'error').toBe('error')
    }
  })

  it('is not in the words of a failure, whatever the service or the network said', async () => {
    const echoing = serving(() => json({ error: { reason: 'UNAUTHORIZED', details: `the token ${TOKEN} is not valid` } }, 401))
    const refused = await wireOf(echoing.fetch).check()
    expect(refused).toMatchObject({ ok: false, failure: { kind: 'token' } })
    const failing = serving(() => { throw new Error(`connect to ${BASE} with Bearer ${TOKEN} failed`) })
    const unreachable = await wireOf(failing.fetch).add(CID, [])
    expect(unreachable).toMatchObject({ ok: false, failure: { kind: 'network' } })
    for (const result of [refused, unreachable]) expect(JSON.stringify(result)).not.toContain(TOKEN)
    for (const result of [refused, unreachable]) expect(JSON.stringify(result)).not.toContain('pins.example.test')
  })

  it('is scrubbed from the detail of a failed pin, and the detail is plain text of a bounded length', async () => {
    const detail = `${'could not find the data '.repeat(20)} ${TOKEN}\u0000‮ <b>x</b>`
    const { fetch } = serving(() => json({ count: 1, results: [status({ status: 'failed', info: { status_details: detail } })] }))
    const found = await wireOf(fetch).find([CID])
    expect(found.ok).toBe(true)
    if (!found.ok) return
    const shown = found.value[0]?.detail ?? ''
    expect(shown).not.toContain(TOKEN)
    expect(shown).not.toMatch(/[\u0000-\u001f‮]/u)
    expect(shown.length).toBeLessThanOrEqual(160)
    expect(shown.startsWith('could not find the data')).toBe(true)
  })
})

describe('the requests', () => {
  it('asks to keep a content id with the hint of where it can be fetched from', async () => {
    const { fetch, seen } = serving(() => json(status(), 202))
    const added = await wireOf(fetch).add(CID, [ORIGIN])
    expect(added).toEqual({ ok: true, value: { requestId: 'req-1', status: 'queued', cid: CID, detail: undefined } })
    expect(seen[0]?.url).toBe(`${BASE}/pins`)
    expect(seen[0]?.init.method).toBe('POST')
    expect(new Headers(seen[0]?.init.headers).get('content-type')).toBe('application/json')
    const body = JSON.parse(String(seen[0]?.init.body)) as Record<string, unknown>
    expect(body).toEqual({ cid: CID, origins: [ORIGIN], name: `Orivon ${CID.slice(0, 16)}` })
  })

  it('sends no origins when it has none', async () => {
    const { fetch, seen } = serving(() => json(status(), 202))
    await wireOf(fetch).add(CID, [])
    expect(JSON.parse(String(seen[0]?.init.body))).not.toHaveProperty('origins')
  })

  it('lists by content id in every status, and removes by the request id', async () => {
    const { fetch, seen } = serving(({ init }) => init.method === 'DELETE' ? new Response(null, { status: 202 }) : json({ count: 1, results: [status({ status: 'pinned' })] }))
    const wire = wireOf(fetch)
    expect(await wire.find([CID, OTHER])).toMatchObject({ ok: true, value: [{ requestId: 'req-1', status: 'pinned', cid: CID }] })
    const asked = new URL(seen[0]?.url ?? '')
    expect(asked.origin + asked.pathname).toBe(`${BASE}/pins`)
    expect(asked.searchParams.get('cid')).toBe(`${CID},${OTHER}`)
    expect(asked.searchParams.get('status')).toBe('queued,pinning,pinned,failed')
    expect(await wire.remove('a/b c')).toEqual({ ok: true, value: undefined })
    expect(seen[1]?.url).toBe(`${BASE}/pins/a%2Fb%20c`)
    expect(seen[1]?.init.method).toBe('DELETE')
  })

  it('reads the name a pin was made under, and takes a pin as made by the browser only when the name is the one `add` writes for that very content id', async () => {
    const added = serving(() => json(status(), 202))
    await wireOf(added.fetch).add(CID, [])
    const writtenName = (JSON.parse(String(added.seen[0]?.init.body)) as { name: string }).name
    expect(writtenName).toBe(pinNameOf(CID))
    const { fetch } = serving(() => json({
      count: 4,
      results: [
        status({ requestid: 'a', pin: { cid: CID, name: writtenName } }),
        status({ requestid: 'b', pin: { cid: CID, name: 'my backup' } }),
        status({ requestid: 'c', pin: { cid: CID } }),
        status({ requestid: 'd', pin: { cid: CID, name: `Orivon ${OTHER.slice(0, 16)}` } })
      ]
    }))
    const found = await wireOf(fetch).find([CID])
    if (!found.ok) throw new Error('the list was not read')
    expect(found.value.map((pin) => [pin.requestId, pin.name, madeByOrivon(pin)])).toEqual([['a', writtenName, true], ['b', 'my backup', false], ['c', undefined, false], ['d', `Orivon ${OTHER.slice(0, 16)}`, false]])
  })

  it('cuts a very long name and never reads a name that is not text', async () => {
    const { fetch } = serving(() => json({ count: 2, results: [status({ requestid: 'a', pin: { cid: CID, name: 'x'.repeat(5000) } }), status({ requestid: 'b', pin: { cid: CID, name: { not: 'text' } } })] }))
    const found = await wireOf(fetch).find([CID])
    if (!found.ok) throw new Error('the list was not read')
    expect(found.value[0]?.name?.length).toBeLessThanOrEqual(MAX_NAME)
    expect(found.value[1]?.name).toBeUndefined()
  })

  it('reads a content id the service spells another way as the one it was asked for', async () => {
    const v0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    const { fetch } = serving(() => json(status({ pin: { cid: v0 } }), 202))
    const added = await wireOf(fetch).add(canonicalCid(v0) ?? '', [])
    expect(added).toMatchObject({ ok: true, value: { cid: canonicalCid(v0) } })
    expect(canonicalCid(v0)?.startsWith('bafy')).toBe(true)
  })
})

describe('what the service answered', () => {
  it('is a fixed sentence for each way it can go wrong', async () => {
    const cases: Array<[Response | Error, string]> = [
      [json({ error: { reason: 'UNAUTHORIZED' } }, 401), 'token'],
      [json({ error: { reason: 'FORBIDDEN' } }, 403), 'token'],
      [json({ error: { reason: 'INSUFFICIENT_FUNDS', details: 'x' } }, 409), 'funds'],
      [json({ error: { reason: 'BAD_REQUEST' } }, 400), 'refused'],
      [json({ error: { reason: 'NOT_FOUND' } }, 404), 'refused'],
      [json({}, 429), 'rate'],
      [json({}, 503), 'server'],
      [new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/' } }), 'redirect'],
      [new Error('socket hang up'), 'network'],
      [json({ error: { reason: 'x' } }, 200), 'shape']
    ]
    for (const [answer, kind] of cases) {
      const { fetch } = serving(() => { if (answer instanceof Error) throw answer; return answer.clone() })
      const result = await wireOf(fetch).find([CID])
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.failure.kind).toBe(kind)
        expect(result.failure.words.length).toBeGreaterThan(10)
      }
    }
  })

  it('names the service\'s own error code only when it is a plain code', async () => {
    const plain = await wireOf(serving(() => json({ error: { reason: 'QUOTA_EXCEEDED' } }, 400)).fetch).add(CID, [])
    const text = await wireOf(serving(() => json({ error: { reason: `see https://pins.example.test/?t=${TOKEN} for more` } }, 400)).fetch).add(CID, [])
    expect(plain).toMatchObject({ ok: false, failure: { kind: 'refused' } })
    expect(!plain.ok && plain.failure.words).toContain('QUOTA_EXCEEDED')
    expect(!text.ok && text.failure.words).not.toContain('pins.example.test')
    expect(JSON.stringify(text)).not.toContain(TOKEN)
  })

  it('is not an answer of the API when it is not shaped like one', async () => {
    const wrong: unknown[] = [
      'not json',
      {},
      { count: 1, results: 'x' },
      { count: 1, results: [{ requestid: '', status: 'pinned', pin: { cid: CID } }] },
      { count: 1, results: [{ requestid: 'r', status: 'done', pin: { cid: CID } }] },
      { count: 1, results: [{ requestid: 'r', status: 'pinned', pin: { cid: 'not a cid' } }] },
      { count: 1, results: Array.from({ length: 1001 }, (_, i) => status({ requestid: `r${String(i)}` })) }
    ]
    for (const body of wrong) {
      const { fetch } = serving(() => typeof body === 'string' ? new Response(body) : json(body))
      expect(await wireOf(fetch).find([CID])).toMatchObject({ ok: false, failure: { kind: 'shape' } })
    }
    const big = serving(() => new Response(`{"count":0,"results":[],"pad":"${'x'.repeat(MAX_ANSWER_BYTES)}"}`))
    expect(await wireOf(big.fetch).check()).toMatchObject({ ok: false, failure: { kind: 'shape' } })
  })

  it('ends a request that takes longer than it was given, or that the caller stops', async () => {
    const hanging: Fetch = async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
    const wire = createPinWire({ fetch: hanging, base: BASE, token: TOKEN, timeoutMs: 30 })
    expect(await wire.check()).toMatchObject({ ok: false, failure: { kind: 'timeout' } })
    const stop = new AbortController()
    const waiting = createPinWire({ fetch: hanging, base: BASE, token: TOKEN, timeoutMs: 60_000 }).check(stop.signal)
    stop.abort()
    expect(await waiting).toMatchObject({ ok: false, failure: { kind: 'timeout' } })
  })
})

describe('a request the road refused for where the service is', () => {
  it.each(['inside', 'connected-inside', 'unobserved', 'proxy'] as const)('is a failure of its own kind, with words that say where the service is, when the reason is %s', async (reason) => {
    const wire = wireOf(async () => await Promise.reject(new HostedRefused(reason)))
    const result = await wire.check()
    expect(result).toMatchObject({ ok: false, failure: { kind: 'local-address' } })
    expect(JSON.stringify(result)).toMatch(/this computer or a local network/)
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it('is a network failure, not a local one, when the name could not be looked up', async () => {
    const wire = wireOf(async () => await Promise.reject(new HostedRefused('unresolved')))
    expect(await wire.check()).toMatchObject({ ok: false, failure: { kind: 'network' } })
  })
})
