import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BEACON_SILENCE_MS, DIRECT_LIGHT_CLIENT_PACE, lightClientPaceOn } from '../pace.js'
import { DIRECT_ROUTE } from '../../../../../protocols/route-pace.js'
import { failoverBeacon } from '../beacon-failover.js'
import { correctedNow, resetHeliosClock, setHeliosClockLead } from '../clock.js'
import { CUT_SHORT } from '../rpc-failover.js'
import { FINALITY_FRESH_MS, MAX_HEAD_AGE_MS } from '../older-head.js'

const NAME = 'https://direct-consensus.orivon.invalid'
const PATH = '/eth/v1/beacon/light_client/bootstrap/0xab'
const A = 'https://a.beacon'
const B = 'https://b.beacon/prefix/'
const SILENCE_MS = 150
/** For the tests that time real streams, long enough that a loaded machine does not read its own delay as a silence. */
const PATIENT_MS = 1_500

type Answer = (init?: RequestInit) => Response | Promise<Response>

function servers (answers: Record<string, Answer>): { fetch: (url: string, init?: RequestInit) => Promise<Response>, asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    fetch: async (url, init) => {
      asked.push(url)
      const answer = answers[url]
      if (answer === undefined) throw Object.assign(new Error(`connect ECONNREFUSED ${url}`), { code: 'ECONNREFUSED' })
      return await answer(init)
    }
  }
}

const json = (status = 200, body: unknown = { data: 1 }): Answer => () => new Response(JSON.stringify(body), { status })
const silent: Answer = async (init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }, { once: true }) })
const atA = `${A}${PATH}`
const atB = `https://b.beacon/prefix${PATH}`

const ask = async (fetch: (url: string, init?: RequestInit) => Promise<Response>, list: readonly string[] = [A, B], silenceMs = SILENCE_MS): Promise<Response> =>
  await failoverBeacon(list, NAME, fetch, silenceMs)(`${NAME}${PATH}`, { method: 'GET' })

describe('failoverBeacon', () => {
  afterEach(() => { resetHeliosClock(); vi.useRealTimers() })

  /** Holds the clock still: two updates of one age, made either side of a slot's start, would be two different updates. */
  const atOneInstant = (): void => { vi.useFakeTimers({ toFake: ['Date'], now: Date.now() }) }

  it('asks the first server the path of the request, and no other when it answers', async () => {
    const s = servers({ [atA]: json() })
    expect(await (await ask(s.fetch)).json()).toEqual({ data: 1 })
    expect(s.asked).toEqual([atA])
  })

  it.each<[string, Answer | undefined]>([
    ['refuses the connection', undefined],
    ['says nothing', silent],
    ['answers 404', json(404)],
    ['answers an error status', json(503)],
    ['answers 429', json(429)],
    ['answers something that is not JSON', () => new Response('<html>blocked</html>')]
  ])('asks the next server when the first %s', async (_why, first) => {
    const s = servers({ ...(first !== undefined && { [atA]: first }), [atB]: json() })
    expect((await ask(s.fetch)).status).toBe(200)
    expect(s.asked.filter((url) => url.endsWith(PATH))).toEqual([atA, atB])
  })

  const finality = (ageSeconds: number): Answer => () => {
    const slot = Math.floor((correctedNow() / 1000 - ageSeconds - 1_606_824_023) / 12)
    return new Response(JSON.stringify({ data: { signature_slot: String(slot), attested_header: { beacon: { slot: String(slot - 1) } }, finality_branch: [] } }))
  }
  const slotOf = async (response: Response): Promise<number> => Number((await response.json() as { data: { signature_slot: string } }).data.signature_slot)

  it('asks the next server when the first gives an old finality update, and takes a recent one', async () => {
    atOneInstant()
    const s = servers({ [atA]: finality(FINALITY_FRESH_MS / 1000 + 60), [atB]: finality(6) })
    expect(await slotOf(await ask(s.fetch))).toBe(await slotOf(await finality(6)()))
    expect(s.asked).toEqual([atA, atB])
  })

  it.each<[string, number]>([['ahead', 3_600_000], ['behind', -3_600_000]])('judges a finality update by the servers\' time on a computer 1 h %s', async (_side, offset) => {
    const signedNow = finality(6)
    const s = servers({ [atA]: signedNow, [atB]: signedNow })
    const real = Date.now
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real.call(Date) + offset)
    setHeliosClockLead(-offset)
    try {
      await ask(s.fetch)
      expect(s.asked).toEqual([atA])
    } finally {
      spy.mockRestore()
      resetHeliosClock()
    }
  })

  it('returns the newest of the old finality updates, and one over any error', async () => {
    atOneInstant()
    const newer = await slotOf(await finality(200)())
    for (const [first, second] of [[finality(200), finality(400)], [finality(400), finality(200)], [finality(200), json(503)], [json(503), finality(200)]] as const) {
      expect(await slotOf(await ask(servers({ [atA]: first, [atB]: second }).fetch))).toBe(newer)
    }
  })

  it.each([['ahead', -3_600_000], ['behind', 3_600_000]])('judges the age of an update by the chain\'s time, on a computer an hour %s', async (_which, lead) => {
    atOneInstant()
    setHeliosClockLead(lead)
    const update = `${A}/eth/v1/beacon/light_client/finality_update`
    const updateB = 'https://b.beacon/prefix/eth/v1/beacon/light_client/finality_update'
    const askFinality = async (list: ReturnType<typeof servers>): Promise<Response> =>
      await failoverBeacon([A, B], NAME, list.fetch, SILENCE_MS)(`${NAME}/eth/v1/beacon/light_client/finality_update`, { method: 'GET' })
    const fresh = servers({ [update]: finality(6), [updateB]: finality(6) })
    await askFinality(fresh)
    expect(fresh.asked).toEqual([update])
    const old = servers({ [update]: finality(600), [updateB]: finality(6) })
    expect(await slotOf(await askFinality(old))).toBe(await slotOf(await finality(6)()))
    expect(old.asked).toEqual([update, updateB])
  })

  describe('with an ear for the finality updates', () => {
    const update = `${A}/eth/v1/beacon/light_client/finality_update`
    const updateB = 'https://b.beacon/prefix/eth/v1/beacon/light_client/finality_update'
    const OLD_SECONDS = FINALITY_FRESH_MS / 1000 + 60
    const askFinality = async (list: ReturnType<typeof servers>, heard: (firstAnswered: boolean) => void = () => {}): Promise<Response> =>
      await failoverBeacon([A, B], NAME, list.fetch, SILENCE_MS, undefined, undefined, 'mainnet', { head: { served: async (_text, firstAnswered) => { heard(firstAnswered) }, updates: () => {} } })(`${NAME}/eth/v1/beacon/light_client/finality_update`, { method: 'GET' })

    it('takes an old update within the limit without asking everybody again, and says whether the first server answered', async () => {
      const heard: boolean[] = []
      const s = servers({ [updateB]: finality(OLD_SECONDS) })
      expect((await askFinality(s, (firstAnswered) => heard.push(firstAnswered))).status).toBe(200)
      expect(s.asked).toEqual([update, updateB])
      expect(heard).toEqual([false])
    })

    it('says the first server answered, though the fallback\'s newer old update is the one handed over', async () => {
      const heard: boolean[] = []
      const s = servers({ [update]: finality(600), [updateB]: finality(OLD_SECONDS) })
      await askFinality(s, (firstAnswered) => heard.push(firstAnswered))
      expect(heard).toEqual([true])
    })

    it('asks everybody again when all there is is past the limit', async () => {
      const s = servers({ [updateB]: finality(MAX_HEAD_AGE_MS / 1000 + 120) })
      await askFinality(s)
      // The silent first server is asked last in the second pass.
      expect(s.asked).toEqual([update, updateB, updateB, update])
    })
  })

  it('returns an answer when every server fails, so Helios reports it', async () => {
    expect((await ask(servers({ [atA]: json(404), [atB]: json(404) }).fetch)).status).toBe(404)
  })

  it('returns a 404 only when no server answered anything else', async () => {
    expect((await ask(servers({ [atA]: json(500), [atB]: json(404) }).fetch)).status).toBe(500)
    expect((await ask(servers({ [atA]: json(404), [atB]: json(500) }).fetch)).status).toBe(500)
    expect((await ask(servers({ [atA]: json(404) }).fetch)).status).toBe(404)
  })

  it('throws when no server could be reached', async () => {
    await expect(ask(servers({}).fetch)).rejects.toThrow(/ECONNREFUSED/)
    await expect(ask(servers({ [atA]: silent, [atB]: silent }).fetch)).rejects.toThrow('no beacon server answered')
  })

  it('moves on from a rate limit and asks that server again seconds later, not after the minute of a silent one', async () => {
    vi.useFakeTimers()
    try {
      let limited = true
      const s = servers({ [atA]: () => limited ? new Response('{}', { status: 429 }) : json()(), [atB]: json() })
      const beacon = failoverBeacon([A, B], NAME, s.fetch, SILENCE_MS)
      expect((await beacon(`${NAME}${PATH}`)).status).toBe(200)
      limited = false
      await vi.advanceTimersByTimeAsync(2_000)
      await beacon(`${NAME}${PATH}`)
      expect(s.asked).toEqual([atA, atB, atA])
    } finally {
      vi.useRealTimers()
    }
  })

  it('says which server gave no answer and which did', async () => {
    const heard: Array<[string, string | undefined]> = []
    const s = servers({ [atA]: silent, [atB]: json() })
    await failoverBeacon([A, B], NAME, s.fetch, SILENCE_MS, undefined, (server, problem) => { heard.push([server, problem]) })(`${NAME}${PATH}`)
    expect(heard).toEqual([[A, 'did not answer in time'], [B, undefined]])
  })

  it('asks one server given alone, and no other', async () => {
    const s = servers({ [atA]: json(503) })
    expect((await ask(s.fetch, [A])).status).toBe(503)
    expect(new Set(s.asked)).toEqual(new Set([atA]))
  })

  it('does not ask the second server while the first is still sending', async () => {
    const trickle: Answer = () => {
      let sent = 0
      // Six pieces, each well inside the silence allowed, together well past it.
      return new Response(new ReadableStream<Uint8Array>({
        pull: async (controller) => {
          await new Promise((resolve) => setTimeout(resolve, PATIENT_MS / 4))
          controller.enqueue(new TextEncoder().encode(['{', '"data"', ':', '"slow', '"', '}'][sent]))
          if (++sent === 6) controller.close()
        }
      }))
    }
    const s = servers({ [atA]: trickle, [atB]: json() })
    expect(await (await ask(s.fetch, [A, B], PATIENT_MS)).json()).toEqual({ data: 'slow' })
    expect(s.asked).toEqual([atA])
  })
})

describe('failoverBeacon, a body that stops arriving', () => {
  const BODY = JSON.stringify({ data: 'x'.repeat(54 * 1024) })
  const open: Array<() => void> = []
  afterEach(() => { for (const close of open.splice(0)) close() })

  async function serve (send: (res: ServerResponse) => void): Promise<{ url: string, requests: () => number }> {
    let requests = 0
    const server = createServer((_req, res) => {
      requests++
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(BODY.length) })
      send(res)
    })
    open.push(() => { server.closeAllConnections(); server.close() })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    return { url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, requests: () => requests }
  }

  it('asks the next server, and keeps asking it first for the requests that follow', async () => {
    const stops = await serve((res) => { res.write(BODY.slice(0, 16 * 1024)) })
    const whole = await serve((res) => { res.end(BODY) })
    const cooled: string[] = []
    const beacon = failoverBeacon([stops.url, whole.url], NAME, globalThis.fetch, PATIENT_MS, (server) => { cooled.push(server) })
    for (let request = 0; request < 4; request++) expect(await (await beacon(`${NAME}${PATH}`, { method: 'GET' })).text()).toBe(BODY)
    expect(stops.requests()).toBe(1)
    expect(whole.requests()).toBe(4)
    expect(cooled).toEqual([stops.url])
  })

  describe('and the requests after it', () => {
    const FINALITY = '/eth/v1/beacon/light_client/finality_update'
    const BLOCK = '/eth/v2/beacon/blocks/9'
    /** A's long answers stop part way; what else is asked goes to `B` through `answerB`. */
    const network = (answerB: () => Response = () => new Response('{"data":"b"}')): { fetch: (url: string, init?: RequestInit) => Promise<Response>, asked: string[] } => {
      const asked: string[] = []
      return {
        asked,
        fetch: async (url) => {
          asked.push(new URL(url).hostname[0]! + (url.endsWith(FINALITY) ? ' short' : ' long'))
          if (!url.startsWith(A)) return answerB()
          return url.endsWith(FINALITY) ? new Response('{"data":"a"}') : new Response(new ReadableStream({ start: (controller) => { controller.enqueue(new TextEncoder().encode('{"da')) } }))
        }
      }
    }
    const beacon = (n: ReturnType<typeof network>, options: Parameters<typeof failoverBeacon>[7] = {}, heard?: Array<string | undefined>): ((path: string) => Promise<Response>) => {
      const through = failoverBeacon([A, B], NAME, n.fetch, SILENCE_MS, undefined, (server, problem) => { if (server === A) heard?.push(problem) }, 'mainnet', options)
      return async (path) => await through(`${NAME}${path}`, { method: 'GET' })
    }

    it('ask it only for the short ones, each on a connection of its own', async () => {
      const n = network()
      const alone: string[] = []
      const heard: Array<string | undefined> = []
      const get = beacon(n, { oneConnection: async (url) => { alone.push(url); return new Response('{"data":"a"}') } }, heard)
      await get(PATH)
      expect(heard).toEqual([CUT_SHORT])
      await get(BLOCK)
      expect(await (await get(FINALITY)).json()).toEqual({ data: 'a' })
      expect(n.asked).toEqual(['a long', 'b long', 'b long'])
      expect(alone).toEqual([`${A}${FINALITY}`])
    })

    it('wait out a limit of the other server rather than ask it', async () => {
      let limits = 1
      const n = network(() => limits-- > 0 ? new Response('{}', { status: 429, headers: { 'retry-after': '0' } }) : new Response('{"data":"b"}'))
      expect((await beacon(n, { cutBefore: [A] })(BLOCK)).status).toBe(200)
      expect(n.asked).toEqual(['b long', 'b long'])
    })

    it('ask it for a long one when every other server has failed', async () => {
      const n = network(() => new Response('{}', { status: 404 }))
      expect((await beacon(n, { cutBefore: [A] })(BLOCK)).status).toBe(404)
      expect(n.asked.slice(0, 2)).toEqual(['b long', 'a long'])
    })

    it('give up on the only server left to ask when it stops as well', async () => {
      const n = network(() => new Response(new ReadableStream({ start: (controller) => { controller.enqueue(new TextEncoder().encode('{"da')) } })))
      await expect(beacon(n, { cutBefore: [A] })(BLOCK)).rejects.toThrow('no beacon server answered')
    })

    it('ask every server when all of them were cut', async () => {
      const n = network()
      expect((await beacon(n, { cutBefore: [A, B] })(BLOCK)).status).toBe(200)
      expect(n.asked).toEqual(['a long', 'b long'])
    })

    it('say which server gave a long answer whole', async () => {
      const whole: string[] = []
      const get = beacon(network(), { arrivedWhole: (server) => { whole.push(server) } })
      await get(FINALITY)
      await get(BLOCK)
      expect(whole).toEqual([B])
    })
  })

  it('is given a silence far shorter than a .eth load waits, on a direct connection', () => {
    expect(DIRECT_LIGHT_CLIENT_PACE.beaconSilenceMs).toBe(BEACON_SILENCE_MS)
    expect(lightClientPaceOn(DIRECT_ROUTE).beaconSilenceMs).toBeLessThan(45_000 / 4)
  })
})

describe('failoverBeacon, a server that has sent nothing', () => {
  const HEDGE_MS = 100
  const BOUND_MS = 3_000
  const after = (ms: number): Answer => async (init) => await new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => { resolve(new Response(JSON.stringify({ data: ms }))) }, ms)
    init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal?.reason) }, { once: true })
  })
  const hedged = (fetch: (url: string, init?: RequestInit) => Promise<Response>, options: Parameters<typeof failoverBeacon>[7] = {}, heard?: Array<[string, string | undefined]>): ((url: string, init?: RequestInit) => Promise<Response>) =>
    failoverBeacon([A, B], NAME, fetch, BOUND_MS, undefined, (server, problem) => { heard?.push([server, problem]) }, 'mainnet', { hedgeAfterMs: HEDGE_MS, ...options })
  const get = async (beacon: (url: string, init?: RequestInit) => Promise<Response>, path = PATH): Promise<unknown> => await (await beacon(`${NAME}${path}`, { method: 'GET' })).json()

  it('asks the next one after the hedge\'s time, not the silence\'s, and asks it first from then on', async () => {
    const s = servers({ [atA]: silent, [atB]: json() })
    const heard: Array<[string, string | undefined]> = []
    const beacon = hedged(s.fetch, {}, heard)
    const began = Date.now()
    await get(beacon)
    expect(Date.now() - began).toBeLessThan(BOUND_MS)
    await get(beacon)
    // Beside them the silent one is asked by itself, for something small.
    expect(s.asked.filter((url) => url.endsWith(PATH))).toEqual([atA, atB, atB])
    expect(heard).toContainEqual([A, 'did not answer in time'])
  })

  it('hedges nobody while the server asked answers before the hedge\'s time', async () => {
    const s = servers({ [atA]: json(), [atB]: json() })
    const beacon = hedged(s.fetch)
    await get(beacon)
    await get(beacon)
    expect(s.asked).toEqual([atA, atA])
  })

  it('sends one hedge at a time to a server, however many requests wait', async () => {
    let atOnce = 0
    let most = 0
    const slow: Answer = async (init) => {
      most = Math.max(most, ++atOnce)
      try { return await after(150)(init) } finally { atOnce-- }
    }
    const s = servers({ [atA]: silent, [atB]: slow })
    const beacon = hedged(s.fetch)
    await Promise.all([get(beacon), get(beacon), get(beacon)])
    expect(most).toBe(1)
  })

  it('asks one that answered an error ahead of one listed before it that was silent, when both are set aside', async () => {
    const C = 'https://c.beacon'
    const atC = `${C}${PATH}`
    let answering = true
    const s = servers({ [atA]: silent, [atB]: json(503), [atC]: async () => answering ? json()() : json(404)() })
    const beacon = failoverBeacon([A, B, C], NAME, s.fetch, BOUND_MS, undefined, undefined, 'mainnet', { hedgeAfterMs: HEDGE_MS })
    await get(beacon)
    answering = false
    s.asked.length = 0
    await beacon(`${NAME}${PATH}`, { signal: AbortSignal.timeout(500) }).catch(() => {})
    expect(s.asked.slice(0, 2)).toEqual([atC, atB])
  })

  it('goes back to one that asked to be waited for after the hedge\'s time, not the silent one\'s', async () => {
    let asks = 0
    const s = servers({ [atA]: silent, [atB]: () => ++asks === 2 ? new Response('{}', { status: 429 }) : json()() })
    const beacon = hedged(s.fetch)
    await get(beacon)
    const began = Date.now()
    await get(beacon)
    expect(Date.now() - began).toBeLessThan(BOUND_MS)
    expect(s.asked.slice(-1)).toEqual([atB])
  })

  it('asks a server held back after the others', async () => {
    const s = servers({ [atA]: json(), [atB]: json() })
    await get(hedged(s.fetch, { heldBack: (server) => server === A }))
    expect(s.asked.filter((url) => url.endsWith(PATH))).toEqual([atB])
  })

  it('tries one held back by itself, so that it is heard as soon as it answers', async () => {
    const s = servers({ [atB]: json(), [`${A}/eth/v1/beacon/light_client/finality_update`]: json() })
    const heard: Array<[string, string | undefined]> = []
    await get(hedged(s.fetch, { heldBack: (server) => server === A }, heard))
    expect(heard).toContainEqual([A, undefined])
  })
})
