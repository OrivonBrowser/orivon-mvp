import { describe, expect, it, vi } from 'vitest'
import type { ConnectedReport } from '../../../route/name-relay/pinned-endpoint.js'
import { ConnectedInside, connectionChecked, createConnectLedger, ProxyInside, ReachRefused, watchPinned } from '../connection-watch.js'
import type { ReadRoad } from '../proxy-road.js'

const URL_A = 'https://pages.example/article'
const PUBLIC = '93.184.216.34'

describe('what a response connected to', () => {
  it('is public when the browser reports a public address, in either family', async () => {
    const ledger = createConnectLedger()
    for (const address of [PUBLIC, '2606:2800:220:1:248:1893:25c8:1946']) {
      const watch = ledger.watch(URL_A)
      ledger.reached(URL_A, address)
      expect(await watch.verdict(), address).toEqual({ kind: 'public' })
      watch.stop()
    }
  })

  it('is inside for this computer, a local network, a link-local or reserved address, and an address that is not one, in every spelling', async () => {
    const ledger = createConnectLedger()
    for (const address of [
      '127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '0.0.0.0', '::', '10.0.0.5', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
      'fe80::1', 'fd00::1', 'fc00::1', '224.0.0.1', '255.255.255.255', '[::1]', 'localhost', 'not an address'
    ]) {
      const watch = ledger.watch(URL_A)
      ledger.reached(URL_A, address)
      expect(await watch.verdict(), address).toEqual({ kind: 'inside' })
      watch.stop()
    }
  })

  it('is inside when any one response of the request came from inside, though another came from a public address', async () => {
    const ledger = createConnectLedger()
    const watch = ledger.watch(URL_A)
    ledger.reached(URL_A, PUBLIC)
    ledger.reached(URL_A, '127.0.0.1')
    expect(await watch.verdict()).toEqual({ kind: 'inside' })
  })

  it('is unobserved when a response is reported with no address, and when none is reported before the wait runs out or the asker leaves', async () => {
    const ledger = createConnectLedger({ waitMs: 15 })
    const none = ledger.watch(URL_A)
    ledger.reached(URL_A, undefined)
    expect(await none.verdict()).toEqual({ kind: 'unobserved' })
    expect(await ledger.watch(URL_A).verdict()).toEqual({ kind: 'unobserved' })
    const leaving = new AbortController()
    const asker = createConnectLedger({ waitMs: 60_000 }).watch(URL_A)
    const pending = asker.verdict(leaving.signal)
    leaving.abort()
    expect(await pending).toEqual({ kind: 'unobserved' })
  })

  it('waits for a report that has not come yet, and gives it as soon as it does', async () => {
    const ledger = createConnectLedger({ waitMs: 60_000 })
    const watch = ledger.watch(URL_A)
    const pending = watch.verdict()
    ledger.reached(URL_A, '10.1.2.3')
    expect(await pending).toEqual({ kind: 'inside' })
  })

  it('hears only the reports about its own address, a fragment aside, and a report about it reaches every request for it', async () => {
    const ledger = createConnectLedger({ waitMs: 15 })
    const one = ledger.watch(`${URL_A}#top`)
    const two = ledger.watch(URL_A)
    const other = ledger.watch('https://pages.example/other')
    ledger.reached(URL_A, '127.0.0.1')
    expect(await one.verdict()).toEqual({ kind: 'inside' })
    expect(await two.verdict()).toEqual({ kind: 'inside' })
    expect(await other.verdict(), 'a report about another address is not its own').toEqual({ kind: 'unobserved' })
  })

  it('forgets a report once the request is let go, so a later request for the same address starts with none', async () => {
    const ledger = createConnectLedger({ waitMs: 15 })
    const first = ledger.watch(URL_A)
    ledger.reached(URL_A, '127.0.0.1')
    first.stop()
    ledger.reached(URL_A, '127.0.0.1')
    expect(await ledger.watch(URL_A).verdict()).toEqual({ kind: 'unobserved' })
  })

  it('puts its listener in place with the first request watched and takes it out with the last', () => {
    const detach = vi.fn()
    const attach = vi.fn(() => detach)
    const ledger = createConnectLedger({ attach })
    expect(ledger.watching(URL_A)).toBe(false)
    const one = ledger.watch(URL_A)
    const two = ledger.watch('https://pages.example/b')
    expect(attach).toHaveBeenCalledTimes(1)
    expect(ledger.watching(`${URL_A}#x`)).toBe(true)
    one.stop()
    one.stop()
    expect(detach).not.toHaveBeenCalled()
    two.stop()
    expect(detach).toHaveBeenCalledTimes(1)
    expect(ledger.watching(URL_A)).toBe(false)
    ledger.watch(URL_A).stop()
    expect(attach).toHaveBeenCalledTimes(2)
  })

  it('lets an address through that a test stands in for, for the address it names alone', async () => {
    const ledger = createConnectLedger({ standsFor: (url) => url.startsWith('https://fixture.test/') })
    const fixture = ledger.watch('https://fixture.test/page')
    ledger.reached('https://fixture.test/page', '127.0.0.1')
    expect(await fixture.verdict()).toEqual({ kind: 'public' })
    const other = ledger.watch('https://other.test/page')
    ledger.reached('https://other.test/page', '127.0.0.1')
    expect(await other.verdict()).toEqual({ kind: 'inside' })
  })
})

describe('a send whose responses are judged by where they came from', () => {
  const page = (): Response => new Response('the page', { status: 200, headers: { 'content-type': 'text/plain' } })

  function setup (address: string | undefined, road: ReadRoad = 'server') {
    const ledger = createConnectLedger({ waitMs: 15 })
    const cancel = vi.fn(async () => undefined)
    const body = { cancel } as unknown as ReadableStream<Uint8Array>
    const send = vi.fn(async (url: string) => {
      ledger.reached(url, address)
      const response = page()
      Object.defineProperty(response, 'body', { value: body })
      return response
    })
    const roads = vi.fn(async () => road)
    return { cancel, send, roads, checked: connectionChecked(send, { ledger, road: roads }), ledger }
  }

  it('hands the response on when it came from a public address, and lets the request go', async () => {
    const { checked, cancel, ledger } = setup(PUBLIC)
    const response = await checked(URL_A, { method: 'GET' })
    expect(response.status).toBe(200)
    expect(cancel).not.toHaveBeenCalled()
    expect(ledger.watching(URL_A)).toBe(false)
  })

  it('cancels the response unread and raises what the record keeps when it came from inside', async () => {
    const { checked, cancel, ledger } = setup('127.0.0.1')
    await expect(checked(URL_A)).rejects.toMatchObject({ name: 'ConnectedInside', outcome: 'connected-inside' })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(ledger.watching(URL_A)).toBe(false)
  })

  it('refuses a response that did not say where it came from, as it cannot be told from one that came from inside', async () => {
    const { checked, cancel } = setup(undefined)
    const failure = await checked(URL_A).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ConnectedInside)
    expect(failure).toMatchObject({ outcome: 'unobserved' })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('judges nothing when the road is a tunnel\'s front, or the open road, whose address is the front\'s or the proxy\'s and not the page\'s', async () => {
    const { checked, cancel } = setup('127.0.0.1', 'unjudged')
    const response = await checked(URL_A)
    expect(response.status).toBe(200)
    expect(cancel).not.toHaveBeenCalled()
  })

  it('refuses a request whose road is a proxy inside before it is sent, watching nothing, and raises what the record keeps', async () => {
    const { checked, send, roads, ledger } = setup(PUBLIC, 'inside-proxy')
    const failure = await checked(URL_A).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ProxyInside)
    expect(failure).toMatchObject({ name: 'ProxyInside', outcome: 'proxy' })
    expect(send, 'not a request').not.toHaveBeenCalled()
    expect(roads).toHaveBeenCalledWith(URL_A)
    expect(ledger.watching(URL_A)).toBe(false)
  })

  it('asks for the road once, before the request, and judges the response by that one answer', async () => {
    const { checked, send, roads } = setup(PUBLIC, 'server')
    roads.mockImplementationOnce(async () => {
      expect(send, 'the request is not made before the road is known').not.toHaveBeenCalled()
      return 'server' as const
    })
    await checked(URL_A)
    expect(roads).toHaveBeenCalledTimes(1)
  })

  it('on a proxy of a public host refuses a response that came from inside, and lets one through whether it came from a public address or said nothing', async () => {
    const inside = setup('127.0.0.1', 'proxied')
    await expect(inside.checked(URL_A)).rejects.toMatchObject({ name: 'ConnectedInside', outcome: 'connected-inside' })
    expect(inside.cancel).toHaveBeenCalledTimes(1)
    for (const address of [PUBLIC, undefined]) {
      const run = setup(address, 'proxied')
      expect((await run.checked(URL_A)).status, String(address)).toBe(200)
      expect(run.cancel).not.toHaveBeenCalled()
    }
  })

  it('sends nothing for an asker that has already left, and still takes the failure of its road', async () => {
    const lost = vi.fn()
    process.on('unhandledRejection', lost)
    try {
      const send = vi.fn(async () => page())
      const checked = connectionChecked(send, { ledger: createConnectLedger(), road: async () => { throw new Error('no road') } })
      await expect(checked(URL_A, { signal: AbortSignal.abort(new Error('left')) })).rejects.toThrow('left')
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      expect(lost).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', lost)
    }
  })

  it('stops waiting for the road when the asker leaves, and sends nothing', async () => {
    const ledger = createConnectLedger()
    const send = vi.fn(async () => page())
    const checked = connectionChecked(send, { ledger, road: async () => await new Promise<never>(() => undefined) })
    const leaving = new AbortController()
    const pending = checked(URL_A, { signal: leaving.signal }).catch((error: unknown) => error)
    leaving.abort(new Error('left'))
    expect(await pending).toMatchObject({ message: 'left' })
    expect(send).not.toHaveBeenCalled()
    expect(ledger.watching(URL_A)).toBe(false)
  })

  it('lets a failed request go, and raises what failed', async () => {
    const ledger = createConnectLedger()
    const checked = connectionChecked(async () => { throw new Error('connection reset') }, { ledger, road: async () => 'server' })
    await expect(checked(URL_A)).rejects.toThrow('connection reset')
    expect(ledger.watching(URL_A)).toBe(false)
  })
})

describe('a send whose name is looked up before the request is made', () => {
  const reply = (): Response => new Response('the page', { status: 200 })

  function setup (refusal: 'inside' | 'unresolved' | undefined, road: ReadRoad = 'server') {
    const ledger = createConnectLedger({ waitMs: 15 })
    const send = vi.fn(async (url: string) => { ledger.reached(url, PUBLIC); return reply() })
    const reach = vi.fn(async () => refusal)
    return { send, reach, ledger, checked: connectionChecked(send, { ledger, road: async () => road, reach }) }
  }

  it('sends nothing and raises the refusal when the lookup says the name leads inside, and watches nothing', async () => {
    for (const refusal of ['inside', 'unresolved'] as const) {
      const { checked, send, reach, ledger } = setup(refusal)
      const failure = await checked(URL_A).catch((error: unknown) => error)
      expect(failure, refusal).toBeInstanceOf(ReachRefused)
      expect(failure).toMatchObject({ name: 'ReachRefused', outcome: refusal })
      expect(reach).toHaveBeenCalledWith(URL_A)
      expect(send, 'not a request').not.toHaveBeenCalled()
      expect(ledger.watching(URL_A)).toBe(false)
    }
  })

  it('sends the request when the lookup finds nothing wrong, and still judges where it connected', async () => {
    const { checked, send } = setup(undefined)
    expect((await checked(URL_A)).status).toBe(200)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('looks the name up only for a request that leaves by the server\'s own road: a proxy or a tunnel resolves the name elsewhere', async () => {
    for (const road of ['proxied', 'unjudged'] as const) {
      const { checked, reach } = setup('inside', road)
      expect((await checked(URL_A)).status, road).toBe(200)
      expect(reach, road).not.toHaveBeenCalled()
    }
    const inside = setup('inside', 'inside-proxy')
    await expect(inside.checked(URL_A)).rejects.toBeInstanceOf(ProxyInside)
    expect(inside.reach, 'a proxy inside is refused before the name is looked up').not.toHaveBeenCalled()
  })

  it('stops waiting for the lookup when the asker leaves, and sends nothing', async () => {
    const ledger = createConnectLedger()
    const send = vi.fn(async () => reply())
    const checked = connectionChecked(send, { ledger, road: async () => 'server', reach: async () => await new Promise<never>(() => undefined) })
    const leaving = new AbortController()
    const pending = checked(URL_A, { signal: leaving.signal }).catch((error: unknown) => error)
    leaving.abort(new Error('left'))
    expect(await pending).toMatchObject({ message: 'left' })
    expect(send).not.toHaveBeenCalled()
  })

  it('looks nothing up for a send that was given no lookup, as the page reader and the Swarm node do', async () => {
    const ledger = createConnectLedger({ waitMs: 15 })
    const send = vi.fn(async (url: string) => { ledger.reached(url, PUBLIC); return reply() })
    expect((await connectionChecked(send, { ledger, road: async () => 'server' })(URL_A)).status).toBe(200)
  })
})

describe('what a pinned endpoint connected to for a host and port', () => {
  /** An endpoint that tells whoever listens what the test says it connected to, and counts its listeners. */
  function endpoint () {
    const listeners = new Set<(report: ConnectedReport) => void>()
    return {
      listeners,
      onConnected: (listener: (report: ConnectedReport) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      connected: (host: string, port: number, address: string): void => { for (const listener of [...listeners]) listener({ host, port, address, road: 'PROXY' }) }
    }
  }

  it('has not moved when the endpoint connected to the pinned address, or has connected to nothing since: a response may ride a connection made earlier', () => {
    const at = endpoint()
    const watch = watchPinned(at, 'pages.example', 443, PUBLIC)
    expect(watch.moved(), 'nothing reported').toBe(false)
    at.connected('pages.example', 443, PUBLIC)
    expect(watch.moved()).toBe(false)
    at.connected('pages.example', 443, PUBLIC)
    expect(watch.moved()).toBe(false)
  })

  it('has moved when the endpoint connected to any other address for the host and port, though another report was the pinned one', () => {
    const at = endpoint()
    const watch = watchPinned(at, 'pages.example', 443, PUBLIC)
    at.connected('pages.example', 443, PUBLIC)
    at.connected('pages.example', 443, '93.184.216.35')
    expect(watch.moved()).toBe(true)
    const inside = watchPinned(at, 'pages.example', 443, PUBLIC)
    at.connected('pages.example', 443, '127.0.0.1')
    expect(inside.moved()).toBe(true)
  })

  it('reads an address as the same address in every spelling the endpoint may report it', () => {
    const at = endpoint()
    const six = watchPinned(at, 'pages.example', 443, '2606:2800:220:1:248:1893:25c8:1946')
    at.connected('pages.example', 443, '2606:2800:0220:0001:0248:1893:25C8:1946')
    expect(six.moved()).toBe(false)
    const spelled = watchPinned(at, 'spelled.example', 443, '93.184.216.34')
    at.connected('spelled.example', 443, '0x5d.184.216.34')
    expect(spelled.moved(), 'a spelling of the same IPv4 address').toBe(false)
    const other = watchPinned(at, 'other.example', 443, '93.184.216.34')
    at.connected('other.example', 443, 'not an address')
    expect(other.moved(), 'a report that is no address is not the pinned one').toBe(true)
  })

  it('hears only the connections for its own host and port, in whatever case and with whatever brackets the endpoint writes them', () => {
    const at = endpoint()
    const watch = watchPinned(at, 'Pages.Example.', 443, PUBLIC)
    at.connected('other.example', 443, '127.0.0.1')
    at.connected('pages.example', 8443, '127.0.0.1')
    expect(watch.moved(), 'another host, and another port').toBe(false)
    at.connected('pages.example', 443, '127.0.0.1')
    expect(watch.moved()).toBe(true)
    const six = watchPinned(at, '[2606:2800:220:1:248:1893:25c8:1946]', 443, '2606:2800:220:1:248:1893:25c8:1946')
    at.connected('2606:2800:220:1:248:1893:25c8:1946', 443, '10.0.0.1')
    expect(six.moved()).toBe(true)
  })

  it('hears nothing from before it began, and nothing once it is let go, and leaves no listener behind', () => {
    const at = endpoint()
    at.connected('pages.example', 443, '127.0.0.1')
    const watch = watchPinned(at, 'pages.example', 443, PUBLIC)
    expect(watch.moved(), 'a connection of an earlier request is not this one\'s').toBe(false)
    expect(at.listeners.size).toBe(1)
    watch.stop()
    watch.stop()
    expect(at.listeners.size).toBe(0)
    at.connected('pages.example', 443, '127.0.0.1')
    expect(watch.moved()).toBe(false)
  })
})

describe('a send on the pinned road', () => {
  const page = (): Response => new Response('the page', { status: 200 })

  function setup (road: ReadRoad, pinned?: ReturnType<typeof vi.fn>) {
    const ledger = createConnectLedger({ waitMs: 15 })
    const send = vi.fn(async () => page())
    const reach = vi.fn(async () => undefined)
    return { ledger, send, reach, checked: connectionChecked(send, { ledger, road: async () => road, reach, ...(pinned === undefined ? {} : { pinned: pinned as unknown as (url: string, init?: RequestInit) => Promise<Response> }) }) }
  }

  it('is made by the pinned send alone, with what the caller gave it, and nothing is watched, looked up or sent by the ordinary one', async () => {
    const pinned = vi.fn(async () => page())
    const { checked, send, reach, ledger } = setup('pinned', pinned)
    const init = { method: 'GET', redirect: 'manual' } as const
    expect((await checked(URL_A, init)).status).toBe(200)
    expect(pinned).toHaveBeenCalledWith(URL_A, init)
    expect(send).not.toHaveBeenCalled()
    expect(reach, 'the pinned road looks the name up itself, once').not.toHaveBeenCalled()
    expect(ledger.watching(URL_A), 'the browser\'s report is the proxy\'s address on this road, which judges nothing').toBe(false)
  })

  it('raises what the pinned send raised, and sends nothing the ordinary way', async () => {
    const { checked, send } = setup('pinned', vi.fn(async () => { throw new ReachRefused('unresolved') }))
    await expect(checked(URL_A)).rejects.toMatchObject({ name: 'ReachRefused', outcome: 'unresolved' })
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing at all when the road is pinned and no pinned send was given, rather than leaving by an unjudged road', async () => {
    const { checked, send } = setup('pinned')
    const failure = await checked(URL_A).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ReachRefused)
    expect(send).not.toHaveBeenCalled()
  })

  it('stops waiting for the road when the asker leaves, and sends nothing', async () => {
    const pinned = vi.fn(async () => page())
    const checked = connectionChecked(vi.fn(async () => page()), { ledger: createConnectLedger(), road: async () => await new Promise<never>(() => undefined), pinned })
    const leaving = new AbortController()
    const pending = checked(URL_A, { signal: leaving.signal }).catch((error: unknown) => error)
    leaving.abort(new Error('left'))
    expect(await pending).toMatchObject({ message: 'left' })
    expect(pinned).not.toHaveBeenCalled()
  })
})
