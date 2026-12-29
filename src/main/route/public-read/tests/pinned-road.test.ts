// The pinned road over the real pinned endpoint and a CONNECT proxy on loopback that stands in for the system's. The request is the one thing scripted:
// `through` makes a CONNECT to the endpoint for the authority of the URL, as Chromium would, and answers a page when the endpoint carried it.
import { connect } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installRelayCallers, relayLookup, sharedPinnedEndpoint } from '../../../route/name-relay/pinned-endpoint.js'
import type { PinnedEndpoint } from '../../../route/name-relay/pinned-endpoint.js'
import { RelayRefusal } from '../../../route/name-relay/relay-failures.js'
import { closeAll, keep, readBytes, startConnectProxy, startEcho } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import type { ConnectProxy } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import type { OwnFetch } from '../../../route/own-requests.js'
import { createPinnedRoad } from '../pinned-road.js'
import type { PinnedRoadDeps } from '../pinned-road.js'

const A = '93.184.216.34'
const B = '93.184.216.35'
const V6 = '2606:2800:220:1:248:1893:25c8:1946'
const PRIVATE = '192.168.1.5'

interface World {
  readonly lookups: Array<[string, string]>
  readonly proxy: ConnectProxy
  readonly through: ReturnType<typeof vi.fn>
  readonly deps: PinnedRoadDeps
  readonly endpoint: () => Promise<PinnedEndpoint>
}

/** The status the endpoint answers a CONNECT for `authority` with. */
async function connectThrough (endpoint: PinnedEndpoint, authority: string): Promise<number> {
  const port = Number(/:(\d+)$/.exec(String(endpoint.config.proxyRules))?.[1])
  const credentials = endpoint.credentials({ isProxy: true, host: '127.0.0.1', port })
  const socket = keep(connect({ host: '127.0.0.1', port }))
  socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\nProxy-Authorization: Basic ${Buffer.from(`orivon:${credentials?.password ?? ''}`).toString('base64')}\r\n\r\n`)
  return Number(/^HTTP\/1\.1 (\d{3})/.exec(await readBytes(socket, 12))?.[1])
}

/** The relay as a caller sees it, over `names`, with a proxy that tunnels every address named in `targets` to a local echo. */
async function startWorld (names: Record<string, readonly string[] | Error | (() => readonly string[])>, before?: (endpoint: PinnedEndpoint, url: string) => void): Promise<World> {
  const echo = await startEcho()
  const proxy = await startConnectProxy({ targets: Object.fromEntries([A, B, V6].flatMap((address) => ['443', '80'].map((port) => [`${address.includes(':') ? `[${address}]` : address}:${port}`, echo.port]))) })
  const lookups: Array<[string, string]> = []
  installRelayCallers({
    lookup: async (host, url) => {
      lookups.push([host, url])
      const found = names[host]
      if (found === undefined) throw new RelayRefusal('not-found')
      if (found instanceof Error) throw found
      return typeof found === 'function' ? found() : found
    },
    systemAnswer: async () => `PROXY 127.0.0.1:${String(proxy.port)}`
  })
  const endpoint = async (): Promise<PinnedEndpoint> => await (sharedPinnedEndpoint() as Promise<PinnedEndpoint>)
  const through = vi.fn(async (pointed: PinnedEndpoint): Promise<OwnFetch> => async (url) => {
    const target = new URL(url)
    before?.(pointed, url)
    const status = await connectThrough(pointed, `${target.hostname}:${target.port === '' ? (target.protocol === 'http:' ? '80' : '443') : target.port}`)
    if (status !== 200) throw new TypeError(`the endpoint answered ${String(status)}`)
    return new Response('the page', { status: 200 })
  })
  return { lookups, proxy, through, endpoint, deps: { lookup: relayLookup, endpoint: sharedPinnedEndpoint, through } }
}

afterEach(async () => {
  installRelayCallers(undefined)
  await closeAll()
})

describe('while the name relay runs', () => {
  it('looks the name up by the relay, once, for the fence, and reads at the first address it found: the proxy is asked for that address and never for the name', async () => {
    const { lookups, proxy, deps } = await startWorld({ 'cdn.example': [A, B] })
    const road = createPinnedRoad(deps)
    expect(road.runs()).toBe(true)
    const read = road.forRead()
    expect(await read.lookup('cdn.example')).toEqual([A, B])
    expect((await read.send('https://cdn.example/page', { method: 'GET' })).status).toBe(200)
    expect(lookups, 'the lookup of the relay, for the name as a website').toEqual([['cdn.example', 'https://cdn.example/']])
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${A}:443 HTTP/1.1`])
  })

  it('asks the relay about an http address as http and pins its default port, 80, where https is 443', async () => {
    const { lookups, proxy, deps } = await startWorld({ 'cdn.example': [A] })
    const read = createPinnedRoad(deps).forRead()
    expect(await read.lookup('cdn.example', 'http')).toEqual([A])
    expect((await read.send('http://cdn.example/page')).status).toBe(200)
    expect(lookups).toEqual([['cdn.example', 'http://cdn.example/']])
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${A}:80 HTTP/1.1`])
  })

  it('reads a name\'s page at the address of the lookup that was judged, however the next answer of the relay would read', async () => {
    let asked = 0
    const { lookups, proxy, deps } = await startWorld({ 'rebind.example': () => { asked += 1; return asked === 1 ? [A] : [PRIVATE] } })
    const read = createPinnedRoad(deps).forRead()
    expect(await read.lookup('rebind.example')).toEqual([A])
    expect((await read.send('https://rebind.example/page')).status).toBe(200)
    expect(lookups, 'the name was not looked up again to make the request').toHaveLength(1)
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${A}:443 HTTP/1.1`])
  })

  it('pins each hop of a read to what that hop\'s own lookup found, as a redirect is a new host and port', async () => {
    const { proxy, deps } = await startWorld({ 'one.example': [A], 'two.example': [B] })
    const read = createPinnedRoad(deps).forRead()
    await read.lookup('one.example')
    await read.send('https://one.example/start')
    await read.lookup('two.example')
    await read.send('https://two.example/landed')
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${A}:443 HTTP/1.1`, `CONNECT ${B}:443 HTTP/1.1`])
  })

  it('reads a literal address at itself, with no lookup, for either family', async () => {
    const { lookups, proxy, deps } = await startWorld({})
    const read = createPinnedRoad(deps).forRead()
    await read.send(`https://${A}/page`)
    await read.send(`https://[${V6}]/page`)
    expect(lookups).toEqual([])
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${A}:443 HTTP/1.1`, `CONNECT [${V6}]:443 HTTP/1.1`])
  })

  it('sends nothing for a name it did not look up, as no address was judged for it', async () => {
    const { proxy, through, deps } = await startWorld({ 'cdn.example': [A] })
    await expect(createPinnedRoad(deps).forRead().send('https://cdn.example/page')).rejects.toMatchObject({ name: 'ReachRefused', outcome: 'unresolved' })
    expect(through).not.toHaveBeenCalled()
    expect(proxy.seen).toEqual([])
  })

  it('does not take the lookup of another read for its own: each read keeps its own addresses', async () => {
    const { through, deps } = await startWorld({ 'cdn.example': [A] })
    const road = createPinnedRoad(deps)
    await road.forRead().lookup('cdn.example')
    await expect(road.forRead().send('https://cdn.example/page')).rejects.toMatchObject({ outcome: 'unresolved' })
    expect(through).not.toHaveBeenCalled()
  })

  it('refuses before any request when one address of the lookup is not public, though the first is', async () => {
    const { proxy, through, deps } = await startWorld({ 'mixed.example': [A, PRIVATE], 'inside.example': [PRIVATE], 'loop.example': ['127.0.0.1'] })
    const read = createPinnedRoad(deps).forRead()
    for (const name of ['mixed.example', 'inside.example', 'loop.example']) {
      await read.lookup(name)
      await expect(read.send(`https://${name}/page`), name).rejects.toMatchObject({ name: 'ReachRefused', outcome: 'inside' })
    }
    expect(through).not.toHaveBeenCalled()
    expect(proxy.seen).toEqual([])
  })

  it('refuses a literal address that is not public, and an empty answer, before any request', async () => {
    const { through, deps } = await startWorld({ 'empty.example': [] })
    const read = createPinnedRoad(deps).forRead()
    await expect(read.send('https://10.0.0.1/page')).rejects.toMatchObject({ outcome: 'inside' })
    await read.lookup('empty.example')
    await expect(read.send('https://empty.example/page')).rejects.toMatchObject({ outcome: 'unresolved' })
    expect(through).not.toHaveBeenCalled()
  })

  it('gives the relay\'s refusal to the fence as it came, so the name is read as one that did not resolve', async () => {
    const { deps } = await startWorld({ 'gone.example': new RelayRefusal('not-found') })
    await expect(createPinnedRoad(deps).forRead().lookup('gone.example')).rejects.toMatchObject({ word: 'not-found' })
  })

  it('makes the request with the url and the init it was given, and in the session of the endpoint it pinned on', async () => {
    const { through, endpoint, deps } = await startWorld({ 'cdn.example': [A] })
    const read = createPinnedRoad(deps).forRead()
    await read.lookup('cdn.example')
    await read.send('https://cdn.example/page', { method: 'GET', redirect: 'manual' })
    expect(through).toHaveBeenCalledWith(await endpoint())
  })

  it('raises what the request raised, and a hop the endpoint refused, without a page', async () => {
    const { deps } = await startWorld({ 'cdn.example': [A] })
    const road = createPinnedRoad({ ...deps, through: async (endpoint) => async () => { endpoint.pin('cdn.example', 443, B, 0); throw new TypeError('the endpoint answered 403') } })
    const read = road.forRead()
    await read.lookup('cdn.example')
    await expect(read.send('https://cdn.example/page')).rejects.toThrow('the endpoint answered 403')
  })

  it('sends nothing when the endpoint will not take the pin', async () => {
    const { endpoint, deps } = await startWorld({ 'cdn.example': [A] })
    ;(await endpoint() as { pin: PinnedEndpoint['pin'] }).pin = () => { throw new TypeError('a pin is for a port') }
    const request = vi.fn(async () => new Response('the page'))
    const read = createPinnedRoad({ ...deps, through: async () => request }).forRead()
    await read.lookup('cdn.example')
    await expect(read.send('https://cdn.example/page')).rejects.toMatchObject({ outcome: 'unresolved' })
    expect(request, 'no request was made').not.toHaveBeenCalled()
  })

  it('refuses a response when the endpoint connected to another address for the host and port than the one pinned, and cancels it unread', async () => {
    const { proxy, deps } = await startWorld({ 'cdn.example': [A] }, (endpoint) => { endpoint.pin('cdn.example', 443, B) })
    const cancel = vi.fn(async () => undefined)
    const road = createPinnedRoad({
      ...deps,
      through: async (endpoint) => {
        const made = await deps.through(endpoint)
        return async (url, init) => {
          const response = await made(url, init)
          Object.defineProperty(response, 'body', { value: { cancel } })
          return response
        }
      }
    })
    const read = road.forRead()
    await read.lookup('cdn.example')
    const failure = await read.send('https://cdn.example/page').catch((error: unknown) => error)
    expect(failure).toMatchObject({ name: 'ConnectedInside', outcome: 'connected-inside' })
    expect(proxy.seen.map((seen) => seen.requestLine), 'the connection went to the other address').toEqual([`CONNECT ${B}:443 HTTP/1.1`])
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('hands a response on that rode a connection made earlier, which has no report of its own', async () => {
    const { proxy, deps } = await startWorld({ 'cdn.example': [A] })
    const read = createPinnedRoad({ ...deps, through: async () => async () => new Response('from a kept connection', { status: 200 }) }).forRead()
    await read.lookup('cdn.example')
    expect(await (await read.send('https://cdn.example/page')).text()).toBe('from a kept connection')
    expect(proxy.seen).toEqual([])
  })

  it('listens to the endpoint only while the request is made, and stops when it answered and when it failed', async () => {
    const { endpoint, deps } = await startWorld({ 'cdn.example': [A] })
    const pointed = await endpoint()
    const real = pointed.onConnected
    let live = 0
    ;(pointed as { onConnected: PinnedEndpoint['onConnected'] }).onConnected = (listener) => { live += 1; const stop = real(listener); return () => { live -= 1; stop() } }
    const during: number[] = []
    const road = createPinnedRoad({ ...deps, through: async () => async (url) => { during.push(live); if (url.endsWith('/fail')) throw new TypeError('reset'); return new Response('ok') } })
    const read = road.forRead()
    await read.lookup('cdn.example')
    await read.send('https://cdn.example/page')
    expect(live, 'after an answer').toBe(0)
    await read.send('https://cdn.example/fail').catch(() => undefined)
    expect(live, 'after a failure').toBe(0)
    expect(during, 'one listener while each request was made').toEqual([1, 1])
  })
})

describe('while the name relay does not run', () => {
  it('has no road: it looks nothing up, and sends nothing', async () => {
    const through = vi.fn()
    const road = createPinnedRoad({ lookup: relayLookup, endpoint: sharedPinnedEndpoint, through })
    expect(road.runs()).toBe(false)
    const read = road.forRead()
    expect(read.lookup('cdn.example')).toBeUndefined()
    await expect(read.send('https://cdn.example/page')).rejects.toMatchObject({ name: 'ReachRefused', outcome: 'unresolved' })
    await expect(read.send(`https://${A}/page`), 'not even a literal: there is no endpoint to pin on').rejects.toMatchObject({ name: 'ReachRefused', outcome: 'unresolved' })
    expect(through).not.toHaveBeenCalled()
  })

  it('stops reading when the relay stops between the lookup and the request', async () => {
    const { through, deps } = await startWorld({ 'cdn.example': [A] })
    const read = createPinnedRoad(deps).forRead()
    await read.lookup('cdn.example')
    installRelayCallers(undefined)
    await expect(read.send('https://cdn.example/page')).rejects.toMatchObject({ outcome: 'unresolved' })
    expect(through).not.toHaveBeenCalled()
  })
})
