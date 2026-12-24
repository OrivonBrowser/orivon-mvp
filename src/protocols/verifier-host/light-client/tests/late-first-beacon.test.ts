import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failoverBeacon } from '../beacon-failover.js'
import { resetHeliosClock } from '../clock.js'
import { FINALITY_FRESH_MS } from '../older-head.js'

// The first beacon server is late, silent or refused, and the second has only an old finality update: when that one is used.

const A = 'https://a.beacon'
const B = 'https://b.beacon'
const NAME = 'https://direct-consensus.orivon.invalid'
const FINALITY = '/eth/v1/beacon/light_client/finality_update'
const BOOTSTRAP = '/eth/v1/beacon/light_client/bootstrap/0xab'
const HEDGE_MS = 2_000
const SILENCE_MS = 5_000
/** Helios asks for a finality update once a slot. */
const POLL_MS = 12_000
const OLD_S = 300

type Answer = (init?: RequestInit) => Response | Promise<Response>

const nowInSlots = (): number => (Date.now() / 1000 - 1_606_824_023) / 12
/** A finality update signed `ageSeconds` ago, as of the moment it is asked. */
const finality = (ageSeconds: number): Answer => () => {
  const slot = Math.floor(nowInSlots() - ageSeconds / 12)
  return new Response(JSON.stringify({ data: { signature_slot: String(slot), attested_header: { beacon: { slot: String(slot - 1) } }, finality_branch: [] } }))
}
/** `answer`, begun after `ms`. */
const after = (ms: number, answer: Answer): Answer => async (init) => await new Promise<Response>((resolve, reject) => {
  const timer = setTimeout(() => { resolve(answer(init)) }, ms)
  init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal?.reason) }, { once: true })
})
const silent: Answer = after(3_600_000, finality(0))
const refused = (code: string): Answer => () => { throw new Error(`net::${code}`) }

interface Poll { readonly signedAgo: number, readonly took: number }

function twoServers (first: Answer, options: Parameters<typeof failoverBeacon>[7] = {}, second: Answer = finality(OLD_S)): { ask: (path: string) => Promise<{ response: Response, took: number }>, poll: () => Promise<Poll>, asked: { first: number, second: number }, first: (answer: Answer) => void } {
  const asked = { first: 0, second: 0 }
  let answers = first
  const beacon = failoverBeacon([A, B], NAME, async (url, init) => {
    if (url.startsWith(A)) { asked.first++; return await answers(init) }
    asked.second++
    return url.endsWith(FINALITY) ? await second(init) : new Response('{"data":1}')
  }, SILENCE_MS, undefined, undefined, undefined, { hedgeAfterMs: HEDGE_MS, ...options })
  const ask = async (path: string): Promise<{ response: Response, took: number }> => {
    const began = Date.now()
    let got: { response: Response, took: number } | undefined
    beacon(`${NAME}${path}`, { method: 'GET' }).then((response) => { got = { response, took: Date.now() - began } }, () => {})
    for (let waited = 0; got === undefined && waited < 60_000; waited += 100) await vi.advanceTimersByTimeAsync(100)
    if (got === undefined) throw new Error('no answer in a minute')
    return got
  }
  return {
    ask,
    asked,
    first: (answer) => { answers = answer },
    poll: async () => {
      const { response, took } = await ask(FINALITY)
      const { data } = await response.json() as { data: { signature_slot: string } }
      const signedAgo = (nowInSlots() - Number(data.signature_slot)) * 12
      await vi.advanceTimersByTimeAsync(Math.max(0, POLL_MS - took))
      return { signedAgo, took }
    }
  }
}

const FRESH_S = FINALITY_FRESH_MS / 1000

beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 24) }) })
afterEach(() => { resetHeliosClock(); vi.useRealTimers() })

describe('an old update of the second beacon server', () => {
  it('is never used while the first begins an answer later than the hedge', async () => {
    const s = twoServers(after(HEDGE_MS * 1.5, finality(6)))
    const polls: Poll[] = []
    for (let i = 0; i < 8; i++) polls.push(await s.poll())
    expect(polls.filter(({ signedAgo }) => signedAgo > FRESH_S)).toEqual([])
  })

  it('is not used from the second poll on when the first begins after its silence\'s time', async () => {
    const s = twoServers(after(8_000, finality(6)))
    const polls: Poll[] = []
    for (let i = 0; i < 8; i++) polls.push(await s.poll())
    expect(polls.slice(1).filter(({ signedAgo }) => signedAgo > FRESH_S)).toEqual([])
  })

  it('waits for the first server\'s whole time once, and after that no longer than the hedge', async () => {
    const s = twoServers(silent)
    const first = await s.poll()
    expect(first.signedAgo).toBeGreaterThan(FRESH_S)
    expect(first.took).toBeGreaterThanOrEqual(SILENCE_MS)
    expect(first.took).toBeLessThanOrEqual(2 * SILENCE_MS + 200)
    for (let i = 0; i < 12; i++) {
      const next = await s.poll()
      expect(next.signedAgo).toBeGreaterThan(FRESH_S)
      expect(next.took).toBeLessThanOrEqual(HEDGE_MS + 200)
    }
  })

  it('costs a start next to nothing: the first server\'s time runs from its first silence', async () => {
    const s = twoServers(silent)
    const began = Date.now()
    await s.ask(BOOTSTRAP)
    await s.ask(FINALITY)
    // The hedge, then the silence's time from the moment the first was found silent.
    expect(Date.now() - began).toBeGreaterThanOrEqual(HEDGE_MS + SILENCE_MS)
    expect(Date.now() - began).toBeLessThanOrEqual(HEDGE_MS + SILENCE_MS + 400)
  })

  it('stops being used within three polls of a slow first server\'s return', async () => {
    const s = twoServers(silent)
    for (let i = 0; i < 6; i++) await s.poll()
    s.first(after(HEDGE_MS * 1.5, finality(6)))
    const polls: Poll[] = []
    for (let i = 0; i < 8; i++) polls.push(await s.poll())
    expect(polls.slice(3).filter(({ signedAgo }) => signedAgo > FRESH_S)).toEqual([])
  })

  it.each(['ERR_CONNECTION_REFUSED', 'ERR_NAME_NOT_RESOLVED'])('is used at once when the first cannot be reached (%s)', async (code) => {
    const s = twoServers(refused(code))
    const poll = await s.poll()
    expect(poll.signedAgo).toBeGreaterThan(FRESH_S)
    expect(poll.took).toBeLessThanOrEqual(100)
    expect(s.asked).toEqual({ first: 1, second: 1 })
  })

  it('does not stand in for a second try of a first server whose own update was old', async () => {
    let asks = 0
    const s = twoServers((init) => finality(asks++ === 0 ? 70 : 6)(init))
    expect((await s.poll()).signedAgo).toBeLessThanOrEqual(FRESH_S)
    expect(asks).toBe(2)
  })

  it('does not stand in for a second try of a first server that failed in a way that passes', async () => {
    let asks = 0
    const s = twoServers((init) => asks++ === 0 ? new Response('{}', { status: 502 }) : finality(6)(init))
    expect((await s.poll()).signedAgo).toBeLessThanOrEqual(FRESH_S)
  })

  it('does not stand in for a second try of a first server that is asked too often', async () => {
    let asks = 0
    const s = twoServers((init) => asks++ === 0 ? new Response('{}', { status: 429 }) : finality(6)(init))
    expect((await s.poll()).signedAgo).toBeLessThanOrEqual(FRESH_S)
  })

  it.each([['', undefined, 1_100], [', and names a long wait', '60', 100]])('is used when the first goes on saying it is asked too often%s', async (_how, retryAfter, atMost) => {
    const s = twoServers(() => new Response('{}', { status: 429, ...(retryAfter !== undefined && { headers: { 'retry-after': retryAfter } }) }))
    for (let i = 0; i < 3; i++) {
      const poll = await s.poll()
      expect(poll.signedAgo).toBeGreaterThan(FRESH_S)
      expect(poll.took).toBeLessThanOrEqual(atMost)
    }
  })

  it('waits for the first server when it came only after a rate limit was waited out', async () => {
    let limits = 1
    const s = twoServers(after(HEDGE_MS * 1.5, finality(6)), { heldBack: (server) => server === A }, () => limits-- > 0 ? new Response('{}', { status: 429 }) : finality(OLD_S)())
    expect((await s.poll()).signedAgo).toBeLessThanOrEqual(FRESH_S)
  })
})
