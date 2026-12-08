import { describe, expect, it } from 'vitest'
import { createConnectLedger } from '../../../../../../main/route/public-read/connection-watch.js'
import type { ReadRoad } from '../../../../../../main/route/public-read/proxy-road.js'
import { parseNodeAddress } from '../address.js'
import { createNodeFetch, NodeRefused } from '../node-fetch.js'
import type { NodeFetch, Roads } from '../node-fetch.js'
import type { CancelKind } from '../../../../publisher/own-node/words.js'

const TOKEN = 'tok-9f2c7a1e5b3d'
const NAME = 'https://bee.example.com'
const PUBLIC = '93.184.216.34'

function addressOf (text: string): Parameters<typeof createNodeFetch>[0]['address'] {
  const parsed = parseNodeAddress(text)
  if (!parsed.ok) throw new Error(parsed.words)
  return parsed
}

/** What a fake road does with the answer it hands back: the address the browser reports for it (`'none'`: the browser reports nothing at all). */
type Reports = string | undefined | 'none'

interface World {
  roads: Roads
  readonly sent: Array<{ readonly road: 'local' | 'route', readonly url: string }>
  readonly lookups: string[]
  readonly roadAsked: string[]
  readonly cancelled: CancelKind[]
  /** How far the body of the last answer was read, and whether it was cancelled. */
  readonly body: { pulled: number, cancelled: boolean }
  reports: Reports
  leaves: ReadRoad
}

/** A node that answers every request, over a ledger that is told where each answer "connected" before the answer is handed on. */
function world (reports: Reports, leaves: ReadRoad = 'server'): World {
  const ledger = createConnectLedger({ waitMs: 20 })
  const state: World = { roads: undefined as unknown as Roads, sent: [], lookups: [], roadAsked: [], cancelled: [], body: { pulled: 0, cancelled: false }, reports, leaves }
  const via = (road: 'local' | 'route'): NodeFetch => async (url) => {
    state.sent.push({ road, url })
    if (road === 'route' && state.reports !== 'none') ledger.reached(url, state.reports)
    const stream = new ReadableStream<Uint8Array>({
      pull (controller) { state.body.pulled += 1; controller.enqueue(new TextEncoder().encode('{"status":"ok"}')); controller.close() },
      cancel () { state.body.cancelled = true }
    }, { highWaterMark: 0 })
    return new Response(stream, { status: 200 })
  }
  state.roads = {
    local: via('local'),
    route: via('route'),
    fence: () => ({ resolveHost: async (name) => { state.lookups.push(name); return [PUBLIC] } }),
    connections: { ledger, road: async (url) => { state.roadAsked.push(url); return state.leaves } }
  }
  return state
}

const fetchOf = (w: World, address = NAME, now?: () => number): NodeFetch => createNodeFetch({
  address: addressOf(address), roads: w.roads, token: async () => TOKEN, deadlineMs: 1000, cancelled: (kind) => { w.cancelled.push(kind) }, ...(now === undefined ? {} : { now })
})

describe('a node reached by its name is judged by where the answer came from', () => {
  it('hands on an answer that came from a public address, in either family, and counts nothing', async () => {
    for (const address of [PUBLIC, '2606:2800:220:1:248:1893:25c8:1946']) {
      const w = world(address)
      const response = await fetchOf(w)(`${NAME}/health`)
      expect(await response.text(), address).toBe('{"status":"ok"}')
      expect(w.cancelled).toEqual([])
    }
  })

  it.each([
    '127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '0.0.0.0', '10.0.0.5', '172.16.0.1', '192.168.1.20', '169.254.169.254', '100.64.0.1', 'fe80::1', 'fd00::1', '224.0.0.1', 'not an address'
  ])('cancels, unread, an answer that came from %s, and says it was the connection that was not trusted', async (inside) => {
    const w = world(inside)
    await expect(fetchOf(w)(`${NAME}/stamps`)).rejects.toMatchObject({ name: 'NodeRefused', kind: 'connected-inside' })
    expect(w.body.cancelled).toBe(true)
    expect(w.body.pulled).toBe(0)
    expect(w.cancelled).toEqual(['connected-inside'])
  })

  it('cancels, unread, an answer the browser reports no address for, and one it reports nothing for before the wait runs out', async () => {
    const empty = world(undefined)
    await expect(fetchOf(empty)(`${NAME}/stamps`)).rejects.toMatchObject({ name: 'NodeRefused', kind: 'unobserved' })
    expect(empty.body).toEqual({ pulled: 0, cancelled: true })
    expect(empty.cancelled).toEqual(['unobserved'])
    const silent = world('none')
    await expect(fetchOf(silent)(`${NAME}/stamps`)).rejects.toMatchObject({ name: 'NodeRefused', kind: 'unobserved' })
    expect(silent.body).toEqual({ pulled: 0, cancelled: true })
    expect(silent.cancelled).toEqual(['unobserved'])
  })

  it('judges every request, not the first: a name that answered from a public address and then from this computer is cancelled the second time', async () => {
    const w = world(PUBLIC)
    const fetch = fetchOf(w)
    expect(await (await fetch(`${NAME}/health`)).text()).toBe('{"status":"ok"}')
    w.reports = '127.0.0.1'
    await expect(fetch(`${NAME}/stamps`)).rejects.toMatchObject({ kind: 'connected-inside' })
    expect(w.cancelled).toEqual(['connected-inside'])
  })

  it('stops trusting the name once an answer came from inside: the next request looks it up again, though its memory had not run out', async () => {
    let clock = 1_000
    const w = world(PUBLIC)
    const fetch = fetchOf(w, NAME, () => clock)
    await fetch(`${NAME}/health`)
    expect(w.lookups).toHaveLength(1)
    w.reports = '10.1.2.3'
    clock += 5_000
    await expect(fetch(`${NAME}/health`)).rejects.toMatchObject({ kind: 'connected-inside' })
    w.reports = PUBLIC
    clock += 5_000
    await fetch(`${NAME}/health`)
    expect(w.lookups, 'the first lookup, then one more after the refusal').toHaveLength(2)
  })

  it('names neither the address it connected to nor the token in what it throws, and the report gets the kind alone', async () => {
    const w = world('192.168.7.7')
    const failure = await fetchOf(w)(`${NAME}/stamps`).catch((error: unknown) => error as Error)
    expect(failure).toBeInstanceOf(NodeRefused)
    expect(`${(failure as Error).message} ${String((failure as Error).stack)}`).not.toMatch(/192\.168|bee\.example|tok-9f2c/)
    expect(w.cancelled.join(' ')).not.toMatch(/192\.168/)
  })

  it('still sends the token as the one header, and sends no redirect-following request, on a judged request', async () => {
    const sentInit: RequestInit[] = []
    const w = world(PUBLIC)
    const route = w.roads.route
    w.roads = { ...w.roads, route: async (url, init) => { sentInit.push(init ?? {}); return await route(url, init) } }
    await fetchOf(w)(`${NAME}/health`)
    expect(new Headers(sentInit[0]?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(sentInit[0]?.redirect).toBe('manual')
    expect(sentInit[0]?.cache, 'a node\'s answer is never taken from a cache, which carries no report of where it came from').toBe('no-store')
  })
})

describe('a node reached by its name through a tunnel', () => {
  it('is not judged by the address: the far end resolves the name and the front is what connected, so an answer from an inside address or from none is handed on', async () => {
    for (const reports of ['127.0.0.1', undefined, 'none'] as const) {
      const w = world(reports, 'unjudged')
      const response = await fetchOf(w)(`${NAME}/health`)
      expect(await response.text(), String(reports)).toBe('{"status":"ok"}')
      expect(w.cancelled).toEqual([])
    }
  })

  it('is asked, for every request, which road it leaves by, since the person can switch the tunnel on between two requests', async () => {
    const w = world(PUBLIC, 'unjudged')
    const fetch = fetchOf(w)
    await fetch(`${NAME}/health`)
    w.leaves = 'server'
    w.reports = '127.0.0.1'
    await expect(fetch(`${NAME}/stamps`)).rejects.toMatchObject({ kind: 'connected-inside' })
    expect(w.roadAsked).toEqual([`${NAME}/health`, `${NAME}/stamps`])
  })
})

describe('a node reached by its name through a proxy', () => {
  it('sends nothing when the proxy is on this computer or a local network', async () => {
    const w = world(PUBLIC, 'inside-proxy')
    await expect(fetchOf(w)(`${NAME}/stamps`)).rejects.toMatchObject({ name: 'NodeRefused', kind: 'proxy' })
    expect(w.sent).toEqual([])
    expect(w.cancelled).toEqual(['proxy'])
  })

  it('hands on an answer that reports no address when the proxy is on a public host, and cancels one that came from inside', async () => {
    const none = world(undefined, 'proxied')
    expect(await (await fetchOf(none)(`${NAME}/health`)).text()).toBe('{"status":"ok"}')
    const inside = world('10.0.0.1', 'proxied')
    await expect(fetchOf(inside)(`${NAME}/health`)).rejects.toMatchObject({ kind: 'connected-inside' })
  })
})

describe('a node on this computer or a home network is not judged by the browser\'s report', () => {
  it('is asked directly and never asks which road, whatever address it connects to', async () => {
    for (const address of ['http://192.168.1.20:1633', 'http://127.0.0.1:1633', 'http://localhost:1633']) {
      const w = world('none', 'server')
      const response = await fetchOf(w, address)(`${address}/health`)
      expect(await response.text(), address).toBe('{"status":"ok"}')
      expect(w.sent.map((each) => each.road)).toEqual(['local'])
      expect(w.roadAsked, address).toEqual([])
      expect(w.cancelled).toEqual([])
    }
  })
})
