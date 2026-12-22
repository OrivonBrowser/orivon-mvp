import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failoverBeacon } from '../beacon-failover.js'
import { RATE_WAIT_MS, limitedAs, pauseBefore } from '../rate-limited.js'

const FIRST = 'https://first.beacon'
const SECOND = 'https://second.beacon'
const NAME = 'https://direct-consensus.orivon.invalid'
const block = (slot: number): string => `/eth/v2/beacon/blocks/${String(slot)}`

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

/** A first server that fails with `code` at once, and a second that takes one request every `everyMs` and refuses the rest. */
function network (code: string, everyMs: number, retryAfter?: string) {
  const asked = { first: 0, second: [] as number[] }
  let free = 0
  const fetch = async (url: string): Promise<Response> => {
    if (url.startsWith(FIRST)) {
      asked.first++
      throw new Error(`net::${code}`)
    }
    asked.second.push(Date.now())
    if (Date.now() < free) return new Response('{}', { status: 429, ...(retryAfter !== undefined && { headers: { 'retry-after': retryAfter } }) })
    free = Date.now() + everyMs
    return new Response(JSON.stringify({ data: url.split('/').at(-1) }))
  }
  return { asked, fetch }
}

const start = (net: ReturnType<typeof network>, signal?: AbortSignal) => {
  const beacon = failoverBeacon([FIRST, SECOND], NAME, net.fetch, 5_000)
  return async (slot: number): Promise<Response> => await beacon(`${NAME}${block(slot)}`, { method: 'GET', ...(signal !== undefined && { signal }) })
}

describe('a beacon server that says it is asked too often, with no other to give the answer', () => {
  it.each(['ERR_CONNECTION_REFUSED', 'ERR_NAME_NOT_RESOLVED'])('is waited for, so that a start whose first server fails with %s gets every block', async (code) => {
    const net = network(code, 5_000)
    const ask = start(net)
    const answers = Promise.all([ask(1), ask(2), ask(3)])
    await vi.advanceTimersByTimeAsync(RATE_WAIT_MS)
    expect((await answers).map(({ status }) => status)).toEqual([200, 200, 200])
    // Three answers, and the refusals between them: a handful, never a burst.
    expect(net.asked.second.length).toBeLessThanOrEqual(12)
    expect(net.asked.first).toBeGreaterThan(0)
  })

  it('is waited for beside a first server that says nothing, which holds no request back a second time', async () => {
    const net = network('ERR_CONNECTION_REFUSED', 5_000)
    const silentFirst = async (url: string): Promise<Response> => url.startsWith(FIRST) ? await new Promise<Response>(() => {}) : await net.fetch(url)
    const beacon = failoverBeacon([FIRST, SECOND], NAME, silentFirst, 5_000)
    const answers = Promise.all([1, 2, 3].map(async (slot) => await beacon(`${NAME}${block(slot)}`, { method: 'GET' })))
    await vi.advanceTimersByTimeAsync(RATE_WAIT_MS)
    expect((await answers).map(({ status }) => status)).toEqual([200, 200, 200])
  })

  it('is given up on after the wait, having been asked a few times, and its refusal is returned', async () => {
    const net = network('ERR_CONNECTION_REFUSED', Number.POSITIVE_INFINITY)
    const ask = start(net)
    await ask(1)
    const refused = ask(2)
    await vi.advanceTimersByTimeAsync(RATE_WAIT_MS + 1_000)
    expect((await refused).status).toBe(429)
    expect(net.asked.second.length).toBeLessThanOrEqual(12)
  })

  it('is asked again no sooner than the server names', async () => {
    const net = network('ERR_CONNECTION_REFUSED', 8_000, '8')
    const ask = start(net)
    await ask(1)
    const next = ask(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await next).status).toBe(200)
    const last = net.asked.second.at(-1)! - net.asked.second.at(-2)!
    expect(last).toBeGreaterThanOrEqual(8_000)
  })

  it('stops waiting when the caller leaves', async () => {
    const leave = new AbortController()
    const net = network('ERR_CONNECTION_REFUSED', Number.POSITIVE_INFINITY)
    const ask = start(net, leave.signal)
    await ask(1)
    const waiting = expect(ask(2)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(1_500)
    leave.abort()
    await waiting
    const asked = net.asked.second.length
    await vi.advanceTimersByTimeAsync(RATE_WAIT_MS)
    expect(net.asked.second).toHaveLength(asked)
  })

  it('is given up on where it says nothing when asked again, though it is the only server', async () => {
    let asks = 0
    const fetch = async (): Promise<Response> => ++asks === 1 ? new Response('{}', { status: 429 }) : await new Promise<Response>(() => {})
    const beacon = failoverBeacon([SECOND], NAME, fetch, 5_000)
    const answer = beacon(`${NAME}${block(1)}`, { method: 'GET' })
    await vi.advanceTimersByTimeAsync(RATE_WAIT_MS + 6_000)
    expect((await answer).status).toBe(429)
  })

  it('ends with the caller leaving while it is being asked again, not with the old refusal', async () => {
    const leave = new AbortController()
    let asks = 0
    const fetch = async (): Promise<Response> => ++asks === 1 ? new Response('{}', { status: 429 }) : await new Promise<Response>(() => {})
    const answer = expect(failoverBeacon([SECOND], NAME, fetch, 5_000)(`${NAME}${block(1)}`, { method: 'GET', signal: leave.signal })).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(asks).toBe(2)
    leave.abort()
    await answer
  })

  it('is not waited for while the first server answers in its place', async () => {
    const fetch = async (url: string): Promise<Response> => url.startsWith(FIRST) ? new Response('{}', { status: 429 }) : new Response('{"data":1}')
    const answer = await failoverBeacon([FIRST, SECOND], NAME, fetch, 5_000)(`${NAME}${block(1)}`, { method: 'GET' })
    expect(answer.status).toBe(200)
    expect(Date.now()).toBe(1_000_000)
  })
})

describe('the pause and what a limit counts', () => {
  it('grows with each refusal to a few seconds, and is what the server named where it did', () => {
    expect([0, 1, 2, 3, 9].map((refusals) => pauseBefore(undefined, refusals))).toEqual([1_000, 2_000, 4_000, 5_000, 5_000])
    expect(pauseBefore(0, 3)).toBe(1_000)
    expect(pauseBefore(20_000, 0)).toBe(20_000)
  })

  it('leaves out the slot or block of the address', () => {
    expect(limitedAs(`${SECOND}${block(15_000_000)}`)).toBe(`${SECOND}/eth/v2/beacon/blocks`)
    expect(limitedAs(`${SECOND}/eth/v1/beacon/light_client/bootstrap/0xab12`)).toBe(`${SECOND}/eth/v1/beacon/light_client/bootstrap`)
    expect(limitedAs(`${SECOND}/eth/v1/beacon/light_client/updates?start_period=1&count=3`)).toBe(`${SECOND}/eth/v1/beacon/light_client/updates`)
  })
})
