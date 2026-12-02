import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClientConfig } from '../../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import { ASK_FEE_HISTORY_METHOD, ASK_LOGS_METHOD, askServersForFeeHistory, askServersForLogs } from '../server-ask.js'
import { resetHeliosClock } from '../clock.js'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const A = 'https://a.rpc'
const B = 'https://b.rpc'
const CONFIG: LightClientConfig = { executionRpcs: [A, B], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }
const FILTER = { fromBlock: '0x10', toBlock: '0x40f', address: ['0x'.padEnd(42, '1')] }
const LOG = { blockNumber: '0x20', logIndex: '0x0' }
const answerWith = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })

describe('askServersForLogs', () => {
  const sent = (answer: Response): { fetch: typeof globalThis.fetch, seen: Array<{ url: string, init: RequestInit | undefined }> } => {
    const seen: Array<{ url: string, init: RequestInit | undefined }> = []
    return { seen, fetch: (async (url: string, init?: RequestInit) => { seen.push({ url, init }); return answer }) as never }
  }

  it('posts the filter as one eth_getLogs, with the signal it was given, and gives the list as it came', async () => {
    const { fetch, seen } = sent(answerWith({ jsonrpc: '2.0', id: 1, result: [LOG] }))
    const signal = new AbortController().signal
    expect(await askServersForLogs(fetch as never, 'https://lane.invalid', FILTER, signal)).toEqual([LOG])
    expect(seen).toHaveLength(1)
    expect(seen[0]!.url).toBe('https://lane.invalid')
    expect(seen[0]!.init).toMatchObject({ method: 'POST', signal })
    expect(JSON.parse(String(seen[0]!.init?.body))).toMatchObject({ method: 'eth_getLogs', params: [FILTER] })
  })

  it.each([
    ['a status', answerWith('busy', 503)],
    ['a JSON-RPC error', answerWith({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'query returned more than 10000 results at https://k.example/key123' } })],
    ['text that is not JSON', answerWith('<html>')],
    ['something that is not a list', answerWith({ jsonrpc: '2.0', id: 1, result: { not: 'a list' } })],
    ['no result', answerWith({ jsonrpc: '2.0', id: 1 })]
  ])('gives no list for %s, and repeats nothing a server said', async (_name, answer) => {
    const { fetch } = sent(answer)
    const error = await askServersForLogs(fetch as never, 'https://lane.invalid', FILTER, undefined).catch((caught: unknown) => caught as Error)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/^the execution servers gave no list of logs: /)
    expect((error as Error).message).not.toContain('key123')
  })

  describe('when every server has rate limited it', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })
    const limited = (retryAfter?: string): Response => answerWith('slow down', 429, retryAfter === undefined ? {} : { 'retry-after': retryAfter })
    const sequence = (answers: Array<() => Response>): { fetch: typeof globalThis.fetch, count: () => number } => {
      let asked = 0
      return { count: () => asked, fetch: (async () => answers[Math.min(asked++, answers.length - 1)]!()) as never }
    }

    it('asks again when they say they are ready, and gives the list it is then given', async () => {
      const { fetch, count } = sequence([() => limited('2'), () => answerWith({ jsonrpc: '2.0', id: 1, result: [LOG] })])
      const pending = askServersForLogs(fetch as never, 'https://lane.invalid', FILTER, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(1_900)
      expect(count()).toBe(1)
      await vi.advanceTimersByTimeAsync(200)
      expect(await pending).toEqual([LOG])
      expect(count()).toBe(2)
    })

    it('goes on asking for as long as its signal allows, and ends with the signal', async () => {
      const { fetch, count } = sequence([() => limited()])
      const controller = new AbortController()
      const pending = askServersForLogs(fetch as never, 'https://lane.invalid', FILTER, controller.signal).catch((error: unknown) => error as Error)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(count()).toBeGreaterThan(3)
      controller.abort()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await pending).toBeInstanceOf(Error)
      const asked = count()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(count()).toBe(asked)
    })

    it('is no list, with nothing waited on, when there is no signal to end the wait', async () => {
      const { fetch, count } = sequence([() => limited('2')])
      const error = await askServersForLogs(fetch as never, 'https://lane.invalid', FILTER, undefined).catch((caught: unknown) => caught as Error)
      expect((error as Error).message).toMatch(/answered 429/)
      expect(count()).toBe(1)
    })

    it('does not wait for a refusal that would be the same each time', async () => {
      const { fetch, count } = sequence([() => answerWith('no', 403)])
      await expect(askServersForLogs(fetch as never, 'https://lane.invalid', FILTER, new AbortController().signal)).rejects.toThrow(/answered 403/)
      expect(count()).toBe(1)
    })
  })
})

describe('startHeliosLightClient -- a list of logs asked of the servers', () => {
  function fakeHelios (): { request: ReturnType<typeof vi.fn>, waitSynced: () => Promise<void>, destroy: () => Promise<void> } {
    return {
      request: vi.fn(async ({ method, params }: { method: string, params?: unknown }) => {
        if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'latest') return { number: '0x1', timestamp: '0x658c1234' }
        if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'finalized') return { timestamp: '0x658c1234' }
        if (method === 'helios_getCurrentCheckpoint') return `0x${'cd'.repeat(32)}`
        throw new Error(`unexpected method in test: ${method}`)
      }),
      waitSynced: async () => {},
      destroy: async () => {}
    }
  }
  const originalFetch = globalThis.fetch
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    resetHeliosClock()
    vi.useRealTimers()
    vi.mocked(createHeliosProvider).mockReset()
    globalThis.fetch = originalFetch
    Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
  })

  async function started (answer: (url: string) => Response, config: LightClientConfig = CONFIG) {
    const helios = fakeHelios()
    vi.mocked(createHeliosProvider).mockResolvedValue(helios as never)
    const posts: string[] = []
    const client = startHeliosLightClient(config, (async (url: string, init?: RequestInit) => {
      posts.push(`${url} ${String(init?.body)}`)
      return answer(url)
    }) as never, () => {})
    await vi.waitFor(() => { if (client.status().state !== 'synced') throw new Error('not synced yet') }, { timeout: 5_000 })
    return { client, helios, posts }
  }
  const ask = async (client: ReturnType<typeof startHeliosLightClient>): Promise<unknown> => await client.provider.request({ method: ASK_LOGS_METHOD, params: [FILTER] })

  it('is one request to the first server, sent by the client and never by Helios', async () => {
    const { client, helios, posts } = await started(() => answerWith({ jsonrpc: '2.0', id: 1, result: [LOG] }))
    expect(await ask(client)).toEqual([LOG])
    expect(posts).toHaveLength(1)
    expect(posts[0]!.startsWith(`${A} `)).toBe(true)
    expect(JSON.parse(posts[0]!.slice(A.length + 1))).toMatchObject({ method: 'eth_getLogs', params: [FILTER] })
    expect(helios.request.mock.calls.some(([args]) => (args as { method: string }).method.includes('Logs'))).toBe(false)
  })

  it('answers the fee history as one request to the first server, sent by the client and never by Helios', async () => {
    const history = { oldestBlock: '0xf6', baseFeePerGas: ['0x1', '0x1'], gasUsedRatio: [0.5], reward: [['0x5']] }
    const { client, helios, posts } = await started(() => answerWith({ jsonrpc: '2.0', id: 1, result: history }))
    expect(await client.provider.request({ method: ASK_FEE_HISTORY_METHOD, params: ['0xa', 'latest', [50]] })).toEqual(history)
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0]!.slice(A.length + 1))).toMatchObject({ method: 'eth_feeHistory', params: ['0xa', 'latest', [50]] })
    expect(helios.request.mock.calls.some(([args]) => (args as { method: string }).method.includes('eeHistory'))).toBe(false)
  })

  it('goes through the failover: a server that answers an error is passed over for the next', async () => {
    const { client, posts } = await started((url) => url === A ? answerWith({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'archive requests need a token' } }) : answerWith({ jsonrpc: '2.0', id: 1, result: [LOG] }))
    expect(await ask(client)).toEqual([LOG])
    expect(posts.map((post) => post.split(' ')[0])).toEqual([A, B])
  })

  it('waits out a server\'s rate limit as any request of the client does, rather than giving no list', async () => {
    let asked = 0
    const { client } = await started(() => ++asked === 1 ? answerWith('slow down', 429, { 'retry-after': '2' }) : answerWith({ jsonrpc: '2.0', id: 1, result: [LOG] }), { ...CONFIG, executionRpcs: [B] })
    const pending = ask(client)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await pending).toEqual([LOG])
    expect(asked).toBe(2)
  })

  it('gives no list when every server fails, and none when the caller\'s signal has ended', async () => {
    const { client } = await started(() => answerWith({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'range too large' } }))
    const failing = ask(client).catch((error: unknown) => error as Error)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(String(await failing)).toMatch(/the execution servers gave no list of logs/)
    const controller = new AbortController()
    controller.abort()
    await expect(client.provider.request({ method: ASK_LOGS_METHOD, params: [FILTER], signal: controller.signal })).rejects.toBeDefined()
  })
})

describe('askServersForFeeHistory', () => {
  const HISTORY = { oldestBlock: '0xf6', baseFeePerGas: ['0x1', '0x1'], gasUsedRatio: [0.5], reward: [['0x5']] }
  const PARAMS = ['0xa', 'latest', [50]]
  const sent = (answer: Response): { fetch: typeof globalThis.fetch, seen: RequestInit[] } => {
    const seen: RequestInit[] = []
    return { seen, fetch: (async (_url: string, init?: RequestInit) => { seen.push(init ?? {}); return answer }) as never }
  }

  it('posts the parameters as one eth_feeHistory and gives the history as it came', async () => {
    const { fetch, seen } = sent(answerWith({ jsonrpc: '2.0', id: 1, result: HISTORY }))
    expect(await askServersForFeeHistory(fetch as never, 'https://lane.invalid', PARAMS, undefined)).toEqual(HISTORY)
    expect(JSON.parse(String(seen[0]!.body))).toMatchObject({ method: 'eth_feeHistory', params: PARAMS })
  })

  it.each([
    ['a status', answerWith('busy', 503)],
    ['a JSON-RPC error', answerWith({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'eth_feeHistory does not exist at https://k.example/key123' } })],
    ['text that is not JSON', answerWith('<html>')],
    ['a list', answerWith({ jsonrpc: '2.0', id: 1, result: [HISTORY] })],
    ['no result', answerWith({ jsonrpc: '2.0', id: 1 })]
  ])('gives no history for %s, and repeats nothing a server said', async (_name, answer) => {
    const error = await askServersForFeeHistory(sent(answer).fetch as never, 'https://lane.invalid', PARAMS, undefined).catch((caught: unknown) => caught as Error)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/^the execution servers gave no fee history: /)
    expect((error as Error).message).not.toContain('key123')
  })
})
