import { describe, expect, it } from 'vitest'
import { createConnectLedger } from '../../standards/web-fetch/connection-watch.js'
import type { ReadRoad } from '../../standards/web-fetch/proxy-road.js'
import { HostedRefused, hostedRoad, RefusalCounts, REFUSAL_REASONS } from '../hosted-road.js'
import type { RefusalReason } from '../hosted-road.js'

const TOKEN = 'sk-hosted-0123456789abcdef'
const NAME = 'https://models.example.com'
const PUBLIC = '93.184.216.34'

/** What a fake hosted server saw: the requests that reached it, with the credential each carried. */
interface Served {
  readonly url: string
  readonly authorization: string | null
  readonly cache: RequestCache | undefined
}

interface World {
  /** Called as the browser's report of the address a response came from; `'none'`: the browser reports nothing at all. */
  reports: string | undefined | 'none'
  leaves: ReadRoad
  /** What the lookup of a name answers, by name; a name not here is public. A `Error` is a lookup that failed. */
  answers: Map<string, readonly string[] | Error>
  readonly served: Served[]
  readonly lookups: string[]
  readonly refused: RefusalReason[]
  /** How far the body of the last answer was read, and whether it was cancelled. */
  readonly body: { pulled: number, cancelled: boolean }
  road: (url: string, init?: RequestInit) => Promise<Response>
}

function world (reports: World['reports'], leaves: ReadRoad = 'server'): World {
  const ledger = createConnectLedger({ waitMs: 20 })
  const state: World = { reports, leaves, answers: new Map(), served: [], lookups: [], refused: [], body: { pulled: 0, cancelled: false }, road: undefined as unknown as World['road'] }
  const send = async (url: string, init?: RequestInit): Promise<Response> => {
    state.served.push({ url, authorization: new Headers(init?.headers).get('authorization'), cache: init?.cache })
    if (state.reports !== 'none') ledger.reached(url, state.reports)
    const stream = new ReadableStream<Uint8Array>({
      pull (controller) { state.body.pulled += 1; controller.enqueue(new TextEncoder().encode('{"data":[]}')); controller.close() },
      cancel () { state.body.cancelled = true }
    }, { highWaterMark: 0 })
    return new Response(stream, { status: 200 })
  }
  state.road = hostedRoad({
    send,
    ledger,
    road: async () => state.leaves,
    fence: () => ({
      resolveHost: async (name) => {
        state.lookups.push(name)
        const answer = state.answers.get(name) ?? [PUBLIC]
        if (answer instanceof Error) throw answer
        return answer
      }
    }),
    refused: (reason) => { state.refused.push(reason) }
  })
  return state
}

const ask = async (w: World, url = `${NAME}/v1/models`): Promise<Response> => await w.road(url, { method: 'GET', headers: { authorization: `Bearer ${TOKEN}` } })

describe('a hosted service whose name leads to a public address', () => {
  it('is asked with the credential, and its answer is handed on whole, in either address family', async () => {
    for (const address of [PUBLIC, '2606:2800:220:1:248:1893:25c8:1946']) {
      const w = world(address)
      const response = await ask(w)
      expect(await response.text(), address).toBe('{"data":[]}')
      expect(w.served.map((each) => each.authorization)).toEqual([`Bearer ${TOKEN}`])
      expect(w.refused).toEqual([])
    }
  })

  it('is asked with no cache, since an answer taken from a cache carries no report of where it came from', async () => {
    const w = world(PUBLIC)
    await ask(w)
    expect(w.served[0]?.cache).toBe('no-store')
  })

  it('looks the name up before every request, port aside, and not once for an address typed as numbers', async () => {
    const w = world(PUBLIC)
    await ask(w)
    await ask(w, `${NAME}:8443/v1/models`)
    expect(w.lookups).toEqual(['models.example.com', 'models.example.com'])
    await ask(w, `https://${PUBLIC}/v1/models`)
    expect(w.lookups, 'a public literal needs no lookup').toHaveLength(2)
  })
})

describe('a hosted service whose name leads inside when it is looked up', () => {
  it.each([
    '127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1', '0.0.0.0', '10.0.0.5', '172.16.0.1', '192.168.1.20', '169.254.169.254', '100.64.0.1', 'fe80::1', 'fd00::1'
  ])('sends nothing, so the credential never reaches a server there, when the name resolves to %s', async (inside) => {
    const w = world(PUBLIC)
    w.answers.set('models.example.com', [inside])
    await expect(ask(w)).rejects.toMatchObject({ name: 'HostedRefused', reason: 'inside' })
    expect(w.served, 'no request left').toEqual([])
    expect(w.refused).toEqual(['inside'])
  })

  it('refuses a name that resolves to one public and one inside address, whole', async () => {
    const w = world(PUBLIC)
    w.answers.set('models.example.com', [PUBLIC, '192.168.1.20'])
    await expect(ask(w)).rejects.toMatchObject({ reason: 'inside' })
    expect(w.served).toEqual([])
  })

  it('refuses a name that resolves to no address at all', async () => {
    const w = world(PUBLIC)
    w.answers.set('models.example.com', [])
    await expect(ask(w)).rejects.toMatchObject({ reason: 'inside' })
    expect(w.served).toEqual([])
  })

  it('refuses, as a name that could not be looked up, one whose lookup failed, and sends nothing', async () => {
    const w = world(PUBLIC)
    w.answers.set('models.example.com', new Error('ENOTFOUND models.example.com'))
    await expect(ask(w)).rejects.toMatchObject({ name: 'HostedRefused', reason: 'unresolved' })
    expect(w.served).toEqual([])
    expect(w.refused).toEqual(['unresolved'])
  })

  it('refuses an address typed as numbers that is not public, without a lookup, and sends nothing', async () => {
    for (const literal of ['https://127.0.0.1/v1', 'https://[::1]/v1', 'https://192.168.1.20/v1', 'https://10.1.2.3:8443/v1']) {
      const w = world(PUBLIC)
      await expect(ask(w, literal), literal).rejects.toMatchObject({ reason: 'inside' })
      expect(w.served, literal).toEqual([])
      expect(w.lookups, literal).toEqual([])
    }
  })

  it('looks the name up again at the next request: a name that was public a moment ago is not trusted', async () => {
    const w = world(PUBLIC)
    await ask(w)
    w.answers.set('models.example.com', ['10.0.0.9'])
    await expect(ask(w)).rejects.toMatchObject({ reason: 'inside' })
    expect(w.served).toHaveLength(1)
  })
})

describe('a hosted service whose name was public when it was looked up and connected somewhere else', () => {
  it.each([
    '127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '0.0.0.0', '10.0.0.5', '172.16.0.1', '192.168.1.20', '169.254.169.254', '100.64.0.1', 'fe80::1', 'fd00::1', '224.0.0.1', 'not an address'
  ])('cancels, unread, an answer that came from %s, and says the connection was not trusted', async (inside) => {
    const w = world(inside)
    await expect(ask(w)).rejects.toMatchObject({ name: 'HostedRefused', reason: 'connected-inside' })
    expect(w.body).toEqual({ pulled: 0, cancelled: true })
    expect(w.refused).toEqual(['connected-inside'])
  })

  it('cancels, unread, an answer the browser reports no address for, and one it reports nothing for before the wait runs out', async () => {
    for (const reports of [undefined, 'none'] as const) {
      const w = world(reports)
      await expect(ask(w)).rejects.toMatchObject({ reason: 'unobserved' })
      expect(w.body, String(reports)).toEqual({ pulled: 0, cancelled: true })
      expect(w.refused).toEqual(['unobserved'])
    }
  })

  it('judges every request, not the first: a name that answered from a public address and then from this computer is cancelled the second time', async () => {
    const w = world(PUBLIC)
    expect(await (await ask(w)).text()).toBe('{"data":[]}')
    w.reports = '127.0.0.1'
    await expect(ask(w)).rejects.toMatchObject({ reason: 'connected-inside' })
    expect(w.refused).toEqual(['connected-inside'])
  })
})

describe('a hosted service reached by a tunnel or a proxy', () => {
  it('is not looked up and not judged by the address through a tunnel: the far end resolves the name and the front is what connected', async () => {
    for (const reports of ['127.0.0.1', undefined, 'none'] as const) {
      const w = world(reports, 'unjudged')
      w.answers.set('models.example.com', ['192.168.1.20'])
      expect(await (await ask(w)).text(), String(reports)).toBe('{"data":[]}')
      expect(w.lookups).toEqual([])
      expect(w.refused).toEqual([])
    }
  })

  it('sends nothing when the proxy is on this computer or a local network', async () => {
    const w = world(PUBLIC, 'inside-proxy')
    await expect(ask(w)).rejects.toMatchObject({ name: 'HostedRefused', reason: 'proxy' })
    expect(w.served).toEqual([])
    expect(w.lookups).toEqual([])
    expect(w.refused).toEqual(['proxy'])
  })

  it('on a proxy of a public host looks nothing up, hands on an answer that reports no address, and cancels one that came from inside', async () => {
    const none = world(undefined, 'proxied')
    none.answers.set('models.example.com', ['192.168.1.20'])
    expect(await (await ask(none)).text()).toBe('{"data":[]}')
    expect(none.lookups).toEqual([])
    const inside = world('10.0.0.1', 'proxied')
    await expect(ask(inside)).rejects.toMatchObject({ reason: 'connected-inside' })
    expect(inside.body.cancelled).toBe(true)
  })

  it('is asked, for every request, which road it leaves by, since the person can switch the tunnel on between two requests', async () => {
    const w = world(PUBLIC, 'unjudged')
    await ask(w)
    w.leaves = 'server'
    w.reports = '127.0.0.1'
    await expect(ask(w)).rejects.toMatchObject({ reason: 'connected-inside' })
  })
})

describe('what a refusal tells', () => {
  it('names neither the address nor the name nor the credential in what it throws, and the count gets the reason alone', async () => {
    const w = world('192.168.7.7')
    w.answers.set('models.example.com', [PUBLIC])
    const failure = await ask(w).catch((error: unknown) => error as Error)
    expect(failure).toBeInstanceOf(HostedRefused)
    expect(`${(failure as Error).message} ${String((failure as Error).stack)}`).not.toMatch(/192\.168|models\.example|sk-hosted/)
    expect(w.refused.join(' ')).not.toMatch(/192\.168|models\.example/)
  })

  it('has fixed words for every reason, none of which holds a digit group or a dot-separated name', () => {
    for (const reason of REFUSAL_REASONS) {
      const words = new HostedRefused(reason).message
      expect(words, reason).toMatch(/^[a-z ,]+$/)
    }
  })

  it('leaves an error that is not a refusal as it was, and counts nothing', async () => {
    const ledger = createConnectLedger({ waitMs: 20 })
    const refused: RefusalReason[] = []
    const road = hostedRoad({ send: async () => { throw new Error('socket hang up') }, ledger, road: async () => 'server', fence: () => ({ resolveHost: async () => [PUBLIC] }), refused: (reason) => { refused.push(reason) } })
    await expect(road(`${NAME}/v1/models`)).rejects.toThrow('socket hang up')
    expect(refused).toEqual([])
    expect(ledger.watching(`${NAME}/v1/models`)).toBe(false)
  })

  it('stops waiting for the lookup when the asker leaves, and sends nothing', async () => {
    const ledger = createConnectLedger({ waitMs: 20 })
    const served: string[] = []
    const road = hostedRoad({
      send: async (url) => { served.push(url); return new Response('x') },
      ledger,
      road: async () => 'server',
      fence: () => ({ resolveHost: async () => await new Promise<never>(() => undefined) }),
      refused: () => undefined
    })
    const leaving = new AbortController()
    const pending = road(`${NAME}/v1/models`, { signal: leaving.signal }).catch((error: unknown) => error)
    leaving.abort(new Error('left'))
    expect(await pending).toMatchObject({ message: 'left' })
    expect(served).toEqual([])
  })
})

describe('the count of refusals', () => {
  it('is by road and reason, above zero only, and starts empty', () => {
    const counts = new RefusalCounts()
    expect(counts.reading()).toEqual({ models: {}, 'sign-in': {}, pinning: {} })
    counts.record('models', 'inside')
    counts.record('models', 'inside')
    counts.record('pinning', 'connected-inside')
    counts.record('sign-in', 'proxy')
    expect(counts.reading()).toEqual({ models: { inside: 2 }, 'sign-in': { proxy: 1 }, pinning: { 'connected-inside': 1 } })
  })

  it('hands out a copy, so a report cannot change the count', () => {
    const counts = new RefusalCounts()
    counts.record('models', 'unobserved')
    const read = counts.reading()
    ;(read.models as Record<string, number>)['unobserved'] = 99
    expect(counts.reading().models).toEqual({ unobserved: 1 })
  })
})
