import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClientConfig } from '../../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import { ASK_LOGS_METHOD, askServersForLogs } from '../server-ask.js'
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
