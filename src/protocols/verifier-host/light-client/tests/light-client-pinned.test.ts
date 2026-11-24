import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClientConfig } from '../../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import { resetHeliosClock } from '../clock.js'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const A = 'https://a.rpc'
const CONFIG: LightClientConfig = { executionRpcs: [A], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }
const LANE = 'https://direct-execution.orivon.invalid'
const HASH = `0x${'ab'.repeat(32)}`
const proof = (id: number): string => JSON.stringify({ jsonrpc: '2.0', id, method: 'eth_getProof', params: [`0x${'11'.repeat(20)}`, [], { blockHash: HASH }] })
const latest = (id: number): string => JSON.stringify({ jsonrpc: '2.0', id, method: 'eth_getProof', params: [`0x${'11'.repeat(20)}`, [], 'latest'] })

describe('startHeliosLightClient -- what a block hash fixes is asked of the servers once', () => {
  const originalFetch = globalThis.fetch
  const originalWebSocket = globalThis.WebSocket
  let failing = false

  beforeEach(() => { failing = false })
  afterEach(() => {
    resetHeliosClock()
    vi.mocked(createHeliosProvider).mockReset()
    globalThis.fetch = originalFetch
    Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
  })

  async function started () {
    const helios = {
      request: vi.fn(async ({ method, params }: { method: string, params?: unknown }) => {
        if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'latest') return { number: '0x1', timestamp: '0x658c1234' }
        if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'finalized') return { timestamp: '0x658c1234' }
        if (method === 'helios_getCurrentCheckpoint') return `0x${'cd'.repeat(32)}`
        if (method === 'eth_call' && failing) throw new Error('proof does not match the block')
        return '0x'
      }),
      waitSynced: async () => {},
      destroy: async () => {}
    }
    vi.mocked(createHeliosProvider).mockResolvedValue(helios as never)
    const posts: string[] = []
    const client = startHeliosLightClient(CONFIG, (async (_url: string, init?: RequestInit) => {
      const body = init?.body
      const text = typeof body === 'string' ? body : new TextDecoder().decode(body as ArrayBuffer)
      posts.push(text)
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(text).id, result: `answer ${String(posts.length)}` }))
    }) as never, () => {})
    await vi.waitFor(() => { if (client.status().state !== 'synced') throw new Error('not synced yet') }, { timeout: 5_000 })
    // Helios reaches the servers only through the process's fetch, by the lane's name.
    const viaHelios = async (body: string): Promise<unknown> => await (await globalThis.fetch(LANE, { method: 'POST', body })).json()
    return { client, viaHelios, posts }
  }

  it('answers the proof Helios asks for a second time from the first, and asks the servers again for a request that names no block hash', async () => {
    const { viaHelios, posts } = await started()
    expect(await viaHelios(proof(1))).toEqual({ jsonrpc: '2.0', id: 1, result: 'answer 1' })
    expect(await viaHelios(proof(2))).toEqual({ jsonrpc: '2.0', id: 2, result: 'answer 1' })
    expect(posts).toHaveLength(1)
    await viaHelios(latest(3))
    await viaHelios(latest(4))
    expect(posts).toHaveLength(3)
  })

  it('asks the servers again once a call has been refused, since the answer kept may be what it refused', async () => {
    const { client, viaHelios, posts } = await started()
    await viaHelios(proof(1))
    failing = true
    await expect(client.provider.request({ method: 'eth_call', params: [{ to: `0x${'22'.repeat(20)}` }, 'latest'] })).rejects.toBeDefined()
    await viaHelios(proof(2))
    expect(posts).toHaveLength(2)
  })
})
