// The reader behind `orivon.fetch` over its redirects, its fence and its ends: how a read follows a hop in the session a tab would move to, what it refuses without telling the page why,
// and how it ends when the page leaves, the server is silent or the connection fails (`page-fetch-world.test-helpers.ts` is the world).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { profilePartitionFor } from '../../route/site-partition.js'
import { setSiteRoutes } from '../../route/site-routes.js'
import { MAX_REDIRECTS } from '../page-fetch.js'
import { page, PUBLIC, redirectTo, rejection, silent, text, world } from './page-fetch-world.test-helpers.js'

vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: () => false }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))

beforeEach(() => {
  setSiteRoutes({ profileFor: (origin) => origin === 'https://tunnelled.example' ? 'nym' : undefined })
  NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }])
})
afterEach(() => {
  setSiteRoutes(undefined)
  NAME_ROUTER.setGroups([])
  BUILTIN_ADDRESSES.claimSchemes([])
  vi.useRealTimers()
})

describe('redirects', () => {
  it('follows a redirect as a link of a tab loads, against the address that answered, and says it did, with the last address', async () => {
    const web = world((url) => url === 'https://example.com/start' ? redirectTo('/next?a=1#f', 301) : page('landed'))
    const result = await web.pageFetch({ input: 'example.com/start' })
    expect(web.sent.map((sent) => sent.url)).toEqual(['https://example.com/start', 'https://example.com/next?a=1'])
    expect(result.head).toMatchObject({ url: 'https://example.com/next?a=1', redirected: true })
    expect(await text(result.body)).toBe('landed')
  })

  it('moves to the session the next address belongs to, as a tab does: a name with a tunnel of its own is read in that tunnel\'s profile', async () => {
    const web = world((url) => url === 'https://example.com/' ? redirectTo('https://tunnelled.example/x') : page())
    await web.pageFetch()
    expect(web.sent.map((sent) => sent.partition)).toEqual([undefined, profilePartitionFor('nym', 'https://tunnelled.example')])
  })

  it('follows twenty redirects and refuses the twenty-first, as unavailable with no reason', async () => {
    const chain = (limit: number) => (url: string) => {
      const step = Number(/\/(\d+)$/.exec(url)?.[1] ?? 0)
      return step < limit ? redirectTo(`https://example.com/${String(step + 1)}`) : page('end')
    }
    const within = world(chain(MAX_REDIRECTS))
    expect(await text((await within.pageFetch({ input: 'example.com/0' })).body)).toBe('end')
    expect(within.sent).toHaveLength(MAX_REDIRECTS + 1)
    const beyond = world(chain(MAX_REDIRECTS + 1))
    expect(await rejection(beyond.pageFetch({ input: 'example.com/0' }))).toEqual({ code: 'unavailable' })
  })

  it('does not count a scheme endpoint\'s canonical redirect, and counts any other redirect of the content', async () => {
    const same = world((url) => url === 'https://example.com/' ? redirectTo('https://vitalik.eth/') : url.endsWith('/final') ? page() : redirectTo('https://vitalik.eth/final'))
    expect((await same.pageFetch()).head.redirected).toBe(true)
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }])
    const canonical = world((url) => url === 'https://fixproto.orivon/hello/' ? redirectTo('https://hello.fixproto.orivon/') : page())
    const result = await canonical.pageFetch({ input: 'fixproto://hello/' })
    expect(canonical.sent.map((sent) => sent.url)).toEqual(['https://fixproto.orivon/hello/', 'https://hello.fixproto.orivon/'])
    expect(result.head).toMatchObject({ url: 'fixproto://hello/', redirected: false })
  })

  it('refuses a redirect to this computer, a local network, credentials or a scheme nothing serves, as unavailable with no reason, sending nothing to it', async () => {
    for (const location of ['http://127.0.0.1/', 'https://192.168.1.1/', 'https://user:pass@example.com/', 'ftp://example.com/', 'nothing-serves://x/', 'javascript:alert(1)']) {
      const web = world(() => redirectTo(location))
      expect(await rejection(web.pageFetch()), location).toEqual({ code: 'unavailable' })
      expect(web.sent, location).toHaveLength(1)
    }
  })

  it('reads a redirect to a name the person\'s resolvers answer through the front, with the caller\'s partition, though the first hop was the engine\'s', async () => {
    const web = world((url) => url === 'https://example.com/' ? redirectTo('https://vitalik.eth/') : page())
    await web.pageFetch()
    expect(web.sent.map((sent) => sent.road)).toEqual(['public-read', 'front'])
    expect(web.sent[1]?.init.headers).toMatchObject({ 'x-orivon-fetch-partition': expect.stringMatching(/ https:\/\/top\.example$/) })
    expect(web.sent[0]?.init.headers).toEqual({})
  })
})

describe('the public-read fence on a name the engine decides', () => {
  it('refuses a name that resolves inside, or to nothing, as unavailable with no platform code, and sends nothing', async () => {
    const web = world(() => page())
    web.names['inside.example'] = ['192.168.1.5']
    web.names['loop.example'] = ['127.0.0.1']
    for (const input of ['inside.example', 'loop.example', 'missing.example']) expect(await rejection(web.pageFetch({ input })), input).toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
  })

  it('refuses a response that came from an address inside, before any of it is read', async () => {
    const web = world(() => page('secret'))
    web.reported = '10.0.0.7'
    expect(await rejection(web.pageFetch())).toEqual({ code: 'unavailable' })
  })

  it('refuses a read whose session\'s proxy is on this computer, before the request is made', async () => {
    const web = world(() => page())
    web.proxy = 'PROXY 127.0.0.1:3128'
    expect(await rejection(web.pageFetch())).toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
  })

  it('judges an http address as one read over http, which a tab opens too', async () => {
    const web = world(() => page('plain'))
    const result = await web.pageFetch({ input: 'http://example.com/a' })
    expect(web.roads).toEqual(['http://example.com/a'])
    expect(result.head.url).toBe('http://example.com/a')
  })

  it('asks the fence of no name the verifier answers: its front judges the address it dials', async () => {
    const web = world(() => page())
    await web.pageFetch({ input: 'vitalik.eth' })
    expect(web.roads).toEqual([])
  })

  it('answers unavailable with no reason when the session\'s own fence cancels the request, as it cancels the tab\'s: a name under a found domain off its carrier', async () => {
    const web = world(() => { throw new Error('net::ERR_BLOCKED_BY_CLIENT') })
    expect(await rejection(web.pageFetch({ input: 'name.alt' }))).toEqual({ code: 'unavailable' })
    web.names['name.alt'] = [PUBLIC]
    const through = world(() => { throw new Error('net::ERR_BLOCKED_BY_CLIENT') })
    expect(await rejection(through.pageFetch({ input: 'vitalik.eth' }))).toEqual({ code: 'unavailable' })
  })

  it('tells the page the network\'s own code for a failure of the network, and nothing for one it cannot name', async () => {
    const refused = world(() => { throw new Error('net::ERR_CONNECTION_REFUSED') })
    expect(await rejection(refused.pageFetch())).toEqual({ code: 'unreachable', platformCode: 'ERR_CONNECTION_REFUSED' })
    const odd = world(() => { throw new TypeError('the server answered with a status no response can carry') })
    expect(await rejection(odd.pageFetch())).toEqual({ code: 'unreachable' })
  })
})

describe('how a read ends', () => {
  it('rejects closed when the page aborts before the head, and sends nothing for a signal already aborted', async () => {
    const web = world(silent)
    const controller = new AbortController()
    const read = rejection(web.pageFetch({ signal: controller.signal }))
    await vi.waitFor(() => { expect(web.sent).toHaveLength(1) })
    controller.abort()
    expect(await read).toEqual({ code: 'closed' })
    const gone = new AbortController()
    gone.abort()
    expect(await rejection(web.pageFetch({ signal: gone.signal }))).toEqual({ code: 'closed' })
  })

  it('rejects timeout when no head comes within the deadline', async () => {
    const web = world(silent, { headMs: 25 })
    expect(await rejection(web.pageFetch())).toEqual({ code: 'timeout' })
  })

  it('counts the deadline over every hop of the read, not for each', async () => {
    const web = world(async (url, init, sent) => url === 'https://example.com/' ? redirectTo('https://other.example/') : await silent(url, init, sent), { headMs: 25 })
    expect(await rejection(web.pageFetch())).toEqual({ code: 'timeout' })
  })

  it('errors the body closed when the page aborts after the head, and the request is ended', async () => {
    let started: AbortSignal | undefined
    const web = world((_url, init) => {
      started = init.signal ?? undefined
      return new Response(new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(new TextEncoder().encode('first')) } }), { status: 200 })
    })
    const controller = new AbortController()
    const result = await web.pageFetch({ signal: controller.signal })
    const reader = result.body?.getReader()
    expect(Buffer.from((await reader?.read())?.value ?? []).toString()).toBe('first')
    controller.abort()
    await expect(reader?.read()).rejects.toMatchObject({ code: 'closed' })
    expect(started?.aborted).toBe(true)
  })

  it('errors the body closed, and ends the request, when the transport ends the read, and again harmlessly', async () => {
    let started: AbortSignal | undefined
    const web = world((_url, init) => { started = init.signal ?? undefined; return new Response(new ReadableStream<Uint8Array>({ start () { /* sends nothing more */ } }), { status: 200 }) })
    const result = await web.pageFetch()
    const reading = result.body?.getReader().read()
    result.abort()
    result.abort()
    await expect(reading).rejects.toMatchObject({ code: 'closed' })
    expect(started?.aborted).toBe(true)
  })

  it('errors the body timeout when the server sends nothing for too long, and reset when the connection fails', async () => {
    const idle = world(() => new Response(new ReadableStream<Uint8Array>({ start () { /* never sends */ } }), { status: 200 }), { bodyIdleMs: 25 })
    await expect((await idle.pageFetch()).body?.getReader().read()).rejects.toMatchObject({ code: 'timeout' })
    const reset = world(() => new Response(new ReadableStream<Uint8Array>({ start (controller) { controller.error(new Error('net::ERR_CONNECTION_RESET')) } }), { status: 200 }))
    await expect((await reset.pageFetch()).body?.getReader().read()).rejects.toMatchObject({ code: 'reset' })
  })

  it('takes nothing from the server that the page has not asked for', async () => {
    let pulls = 0
    const web = world(() => new Response(new ReadableStream<Uint8Array>({ pull (controller) { pulls += 1; controller.enqueue(new Uint8Array(1024)) } }, { highWaterMark: 0 }), { status: 200 }))
    const result = await web.pageFetch()
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    expect(pulls).toBe(0)
    const reader = result.body?.getReader()
    await reader?.read()
    expect(pulls).toBe(1)
    await reader?.cancel()
  })
})
