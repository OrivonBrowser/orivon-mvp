import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGREEING, MAX_BYTES, PATIENCE_MS, SERVERS, SERVER_HOSTS, agreed } from '../servers.js'
import type { Ask, RpcFetch } from '../servers.js'
import { fakeServers, never } from './fake-servers.js'

const [first, second, third, fourth] = SERVERS.polygon as readonly [string, string, string, string]
const says = (value: string) => (): string => value
const fails = (): never => { throw new Error('down') }
const read = async (ask: Ask): Promise<unknown> => await ask('eth_call', [])
const live = (): AbortSignal => new AbortController().signal
const hosts = (servers: ReturnType<typeof fakeServers>): string[] => servers.asked.map((each) => each.host)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('what two servers say alike', () => {
  it('is the answer, and no third server hears of the name', async () => {
    const servers = fakeServers({}, says('a'))
    await expect(agreed('polygon', servers.fetch, live(), read)).resolves.toBe('a')
    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 4)
    expect(hosts(servers)).toEqual([first, second])
  })

  it('is asked of the next server when one fails', async () => {
    const servers = fakeServers({ [first]: fails }, says('a'))
    await expect(agreed('polygon', servers.fetch, live(), read)).resolves.toBe('a')
    expect(hosts(servers)).toEqual([first, second, third])
  })

  it('outvotes a server that says something else', async () => {
    const servers = fakeServers({ [first]: says('forged') }, says('a'))
    await expect(agreed('polygon', servers.fetch, live(), read)).resolves.toBe('a')
  })

  it('does not wait for a silent server', async () => {
    const servers = fakeServers({ [first]: () => never }, says('a'))
    const answer = agreed('polygon', servers.fetch, live(), read)
    await vi.advanceTimersByTimeAsync(PATIENCE_MS)
    await expect(answer).resolves.toBe('a')
    expect(hosts(servers)).toEqual([first, second, third])
  })
})

describe('no answer', () => {
  it('is given on the word of one server alone', async () => {
    const servers = fakeServers({ [first]: says('a') }, fails)
    await expect(agreed('polygon', servers.fetch, live(), read)).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringMatching(/not enough Polygon servers/) })
    expect(hosts(servers)).toEqual([first, second, third, fourth])
  })

  it('is given when every server says something else', async () => {
    let n = 0
    const servers = fakeServers({}, () => String(n++))
    await expect(agreed('polygon', servers.fetch, live(), read)).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringMatching(/do not say the same thing/) })
  })

  it('is waited for once the call is over', async () => {
    const over = new AbortController()
    const servers = fakeServers({}, () => never)
    const answer = agreed('polygon', servers.fetch, over.signal, read)
    const refused = expect(answer).rejects.toThrow('gone')
    over.abort(new Error('gone'))
    await refused
    const before = servers.asked.length
    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 6)
    expect(servers.asked.length - before).toBeLessThanOrEqual(0)
  })

  it('is read from a reply that is too long, not JSON, or an error status', async () => {
    for (const body of [() => new Response('x'.repeat(MAX_BYTES + 1)), () => new Response('<html>'), () => new Response('{"result":"a"}', { status: 429 }), () => new Response('{"result":"a","error":{"code":1}}'), () => new Response('[]')]) {
      const fetch: RpcFetch = async () => body()
      await expect(agreed('polygon', fetch, live(), read)).rejects.toMatchObject({ failure: 'unavailable' })
    }
  })
})

describe('a request', () => {
  it('carries no cookie and no referrer, and follows no redirect', async () => {
    const servers = fakeServers({}, says('a'))
    await agreed('base', servers.fetch, live(), read)
    expect(servers.asked[0]?.init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' })
  })
})

describe('the servers', () => {
  it('are enough on every chain, each run by another company', () => {
    const company = (host: string): string => host.split('.').slice(-2).join('.')
    for (const [chain, list] of Object.entries(SERVERS)) {
      expect(list.length, chain).toBeGreaterThanOrEqual(AGREEING)
      expect(new Set(list.map(company)).size, chain).toBe(list.length)
      expect(list.every((host) => SERVER_HOSTS.includes(host)), chain).toBe(true)
    }
  })
})
