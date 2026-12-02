import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keccak256 } from 'viem'
import type { Hex } from 'viem'
import type { LightClientConfig } from '../../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import { SendFailure } from '../single-send.js'
import { resetHeliosClock } from '../clock.js'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const A = 'https://a.rpc'
const B = 'https://b.rpc'
const CONFIG: LightClientConfig = { executionRpcs: [A, B], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }
const RAW: Hex = `0x02${'cd'.repeat(30)}`

/** A Helios that answers a head and nothing else: a send handed to it fails the test. */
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

describe('startHeliosLightClient -- a signed transaction', () => {
  async function started (answer: () => Response): Promise<{ client: ReturnType<typeof startHeliosLightClient>, helios: ReturnType<typeof fakeHelios>, posts: string[] }> {
    const helios = fakeHelios()
    vi.mocked(createHeliosProvider).mockResolvedValue(helios as never)
    const posts: string[] = []
    const client = startHeliosLightClient(CONFIG, (async (url: string, init?: RequestInit) => {
      posts.push(`${url} ${String(init?.body)}`)
      return answer()
    }) as never, () => {})
    await vi.waitFor(() => { if (client.status().state !== 'synced') throw new Error('not synced yet') }, { timeout: 5_000 })
    return { client, helios, posts }
  }

  it('is sent once to the first execution server, by the client and not by Helios', async () => {
    const { client, helios, posts } = await started(() => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: keccak256(RAW) })))
    expect(await client.provider.request({ method: 'eth_sendRawTransaction', params: [RAW] })).toBe(keccak256(RAW))
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatch(new RegExp(`^${A} .*eth_sendRawTransaction`))
    expect(helios.request.mock.calls.map(([args]) => (args as { method: string }).method)).not.toContain('eth_sendRawTransaction')
  })

  it('is not sent again, to the second server or to the first, when the server refuses it for a reason of the transaction', async () => {
    const { client, posts } = await started(() => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'insufficient funds for gas * price + value' } })))
    await expect(client.provider.request({ method: 'eth_sendRawTransaction', params: [RAW] })).rejects.toBeInstanceOf(SendFailure)
    expect(posts).toHaveLength(1)
    expect(posts[0]).not.toContain(B)
  })

  it('is sent once to the second server, and to no more, when the first refuses it for a reason of its own', async () => {
    let asked = 0
    const { client, posts } = await started(() => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, ...(++asked === 1 ? { error: { code: -32000, message: 'replacement transaction underpriced' } } : { result: keccak256(RAW) }) })))
    expect(await client.provider.request({ method: 'eth_sendRawTransaction', params: [RAW] })).toBe(keccak256(RAW))
    expect(posts).toHaveLength(2)
    expect(posts[0]).toMatch(new RegExp(`^${A} `))
    expect(posts[1]).toMatch(new RegExp(`^${B} `))
  })

  it('is refused with the word for the refusal of the second server when it refuses too', async () => {
    const { client, posts } = await started(() => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'transaction underpriced' } })))
    await expect(client.provider.request({ method: 'eth_sendRawTransaction', params: [RAW] })).rejects.toMatchObject({ outcome: 'rejected', reason: 'underpriced' })
    expect(posts).toHaveLength(2)
  })
})
