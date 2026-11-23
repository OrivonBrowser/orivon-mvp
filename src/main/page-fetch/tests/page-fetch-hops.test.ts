// The reader behind `orivon.fetch` over its redirects, its fence and its ends: how a read follows a hop in the session a tab would move to, what it refuses without telling the page why,
// and how it ends when the page leaves, the server is silent or the connection fails (`page-fetch-world.test-helpers.ts` is the world).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { LOADED_UNDER_HEADER } from '../../../loader/fetch/content-root.js'
import { setOwnRequests } from '../../route/own-requests.js'
import type { OwnRequests } from '../../route/own-requests.js'
import { profilePartitionFor } from '../../route/site-partition.js'
import { setSiteRoutes } from '../../route/site-routes.js'
import { MAX_REDIRECTS } from '../page-fetch.js'
import { page, PUBLIC, redirectTo, rejection, silent, text, world } from './page-fetch-world.test-helpers.js'

vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: () => false }))
vi.mock('../../shell/app-session.js', () => ({ runsAsWebsite: () => false, appSessionPartition: (origin: string) => origin === 'https://routedapp.example' || origin === 'https://routedapp.eth' ? 'orivon-app-partition' : undefined }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))

beforeEach(() => {
  setSiteRoutes({ profileFor: (origin) => origin === 'https://tunnelled.example' ? 'nym' : undefined })
  NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }])
})
afterEach(() => {
  setSiteRoutes(undefined)
  setOwnRequests(undefined)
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

  it('answers unavailable with no reason when the front of a name on the integration path refuses the connection, as it does for a record that names an address inside', async () => {
    const web = world(() => { throw new Error('net::ERR_TUNNEL_CONNECTION_FAILED') })
    expect(await rejection(web.pageFetch({ input: 'vitalik.eth' }))).toEqual({ code: 'unavailable' })
    expect(await rejection(web.pageFetch({ input: 'example.com' })), 'a name the engine decides keeps the network\'s own code').toEqual({ code: 'unreachable', platformCode: 'ERR_TUNNEL_CONNECTION_FAILED' })
  })

  it('tells the page the network\'s own code for a failure of the network, and nothing for one it cannot name', async () => {
    const refused = world(() => { throw new Error('net::ERR_CONNECTION_REFUSED') })
    expect(await rejection(refused.pageFetch())).toEqual({ code: 'unreachable', platformCode: 'ERR_CONNECTION_REFUSED' })
    const odd = world(() => { throw new TypeError('the server answered with a status no response can carry') })
    expect(await rejection(odd.pageFetch())).toEqual({ code: 'unreachable' })
  })
})

/** The browser's own requests as another tab's tunnel choice leaves them: `siteTunnelled` names whatever origin some tab with a tunnel choice shows. */
function ownRequests (settings: { everywhere: boolean, tunnelled: (origin: string) => boolean }): OwnRequests {
  const refusing = async (): Promise<Response> => { throw new Error('no request here') }
  return { everywhere: () => settings.everywhere, isRouted: () => settings.everywhere, tunnel: refusing, direct: refusing, directSession: () => ({}), siteTunnelled: settings.tunnelled }
}

describe('the route a hop is judged by', () => {
  it('is the route of the session the read is made in, not what another tab\'s tunnel choice makes of the address: a name that resolves inside is refused', async () => {
    setOwnRequests(ownRequests({ everywhere: false, tunnelled: (origin) => origin === 'https://attacker.example' }))
    const web = world(() => page('the router\'s page'))
    web.names['attacker.example'] = ['192.168.1.1']
    expect(await rejection(web.pageFetch({ input: 'attacker.example' }))).toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
  })

  it('is the tunnel for the shared session while the whole browser is on it, whose far end resolves the name: none is looked up here', async () => {
    setOwnRequests(ownRequests({ everywhere: true, tunnelled: () => false }))
    const web = world(() => page('far end'))
    delete web.names['example.com']
    expect((await web.pageFetch({ input: 'example.com' })).head.status).toBe(200)
  })

  it('is the tunnel for the profile session of a tab with a tunnel choice, whatever the browser-wide setting says', async () => {
    setOwnRequests(ownRequests({ everywhere: false, tunnelled: () => false }))
    const web = world(() => page('far end'))
    web.choice = 'nym'
    delete web.names['example.com']
    expect((await web.pageFetch({ input: 'example.com' })).head.status).toBe(200)
  })
})

describe('the route of the session of an installed app', () => {
  it('is the tunnel its own session leaves by: no name is looked up here for the app\'s address, whatever the browser-wide setting says', async () => {
    const web = world(() => page('through the app\'s tunnel'))
    web.tunnelled.add('orivon-app-partition')
    expect((await web.pageFetch({ input: 'routedapp.example' })).head.status).toBe(200)
    expect(web.sent.map((sent) => sent.partition)).toEqual(['orivon-app-partition'])
  })

  it('is judged here when the app\'s session does not leave by a tunnel, as an app set to go direct: a name that resolves inside is refused', async () => {
    setOwnRequests(ownRequests({ everywhere: true, tunnelled: () => false }))
    const web = world(() => page('the router\'s page'))
    web.names['routedapp.example'] = ['192.168.1.1']
    expect(await rejection(web.pageFetch({ input: 'routedapp.example' }))).toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
  })

  it('is no route yet while the app is routed and its session is not pointed at its front: nothing is sent, so nothing leaves as the system does', async () => {
    const web = world(() => page('the app\'s server saw the person\'s own address'))
    web.unpointed.add('orivon-app-partition')
    web.names['routedapp.example'] = [PUBLIC]
    expect(await rejection(web.pageFetch({ input: 'routedapp.example' }))).toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
    expect(web.roads).toEqual([])
  })

  it('is the same for a name on the integration path: the front is not asked, and nothing is sent', async () => {
    const web = world(() => page('the app\'s server saw the person\'s own address'))
    web.unpointed.add('orivon-app-partition')
    expect(await rejection(web.pageFetch({ input: 'routedapp.eth' }))).toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
    expect(web.decided).toEqual([])
  })

  it('is read as a tab reads it once the session is pointed, and a session of another partition is not held back by it', async () => {
    const web = world(() => page('through the app\'s tunnel'))
    web.tunnelled.add('orivon-app-partition')
    expect((await web.pageFetch({ input: 'routedapp.example' })).head.status).toBe(200)
    web.unpointed.add('orivon-app-partition')
    expect((await web.pageFetch({ input: 'example.com' })).head.status).toBe(200)
  })
})

describe('the lookup of a name the engine decides', () => {
  it('ends at once when the page leaves while the lookup never answers, and sends nothing', async () => {
    const web = world(() => page())
    web.hanging.add('slow.example')
    const controller = new AbortController()
    const read = rejection(web.pageFetch({ input: 'slow.example', signal: controller.signal }))
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    controller.abort()
    expect(await Promise.race([read, new Promise((resolve) => { setTimeout(() => { resolve('still waiting for the lookup') }, 500) })])).toEqual({ code: 'closed' })
    expect(web.sent).toEqual([])
  })

  it('ends with the head deadline when the lookup never answers', async () => {
    const web = world(() => page(), { headMs: 25 })
    web.hanging.add('slow.example')
    expect(await Promise.race([rejection(web.pageFetch({ input: 'slow.example' })), new Promise((resolve) => { setTimeout(() => { resolve('still waiting for the lookup') }, 500) })])).toEqual({ code: 'timeout' })
  })

  it('starts no lookup for a read whose page has already left', async () => {
    const web = world(() => page())
    web.hanging.add('slow.example')
    const gone = new AbortController()
    gone.abort()
    expect(await rejection(web.pageFetch({ input: 'slow.example', signal: gone.signal }))).toEqual({ code: 'closed' })
  })
})

describe('the decision a name on the integration path is trusted under', () => {
  const checked = (): Response => page('x', { headers: { [LOADED_UNDER_HEADER]: 'checked' } })

  it('has the front decide the host before the request is sent, as the request stamp does', async () => {
    let decidedWhenSent: string[] = []
    const web = world(() => { decidedWhenSent = [...web.decided]; return checked() })
    await web.pageFetch({ input: 'vitalik.eth/x' })
    expect(decidedWhenSent).toEqual(['vitalik.eth'])
  })

  it('does not trust the verifier\'s marks when the front re-decided the host while the request was out: address when it was sent, content at the head', async () => {
    const web = world(() => { web.decision = 'content'; return checked() })
    web.decision = 'address'
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(false)
  })

  it('does not trust them either when it was content when the request was sent and another decision stands at the head', async () => {
    const web = world(() => { web.decision = 'address'; return checked() })
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(false)
  })

  it('does not trust them when no decision stood before the request was sent, whatever stands at the head', async () => {
    const web = world(() => { web.decision = 'content'; return checked() })
    web.decision = undefined
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(false)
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
