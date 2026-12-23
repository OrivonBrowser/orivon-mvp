import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startHeliosLightClient } from '../light-client.js'
import { CUT_SHORT_REASON } from '../helios-errors.js'
import type { LightClientConfig } from '../../protocol.js'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const CHECKPOINT = `0x${'ab'.repeat(32)}`
const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: CHECKPOINT }
const originalFetch = globalThis.fetch
const originalWebSocket = globalThis.WebSocket

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(createHeliosProvider).mockReset()
  globalThis.fetch = originalFetch
  Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
})

describe('startHeliosLightClient -- a network that stops every long answer part way', () => {
  it('answers a load that waits for the first sync as soon as both servers were cut, and says why', async () => {
    const helios = { request: async () => { throw new Error('never synced') }, destroy: async () => {}, waitSynced: async () => { await globalThis.fetch(`https://direct-consensus.orivon.invalid/eth/v1/beacon/light_client/bootstrap/${CHECKPOINT}`); await new Promise(() => {}) } }
    vi.mocked(createHeliosProvider).mockResolvedValue(helios as never)
    const cut = (async () => new Response(new ReadableStream({ start: (controller) => { controller.enqueue(new TextEncoder().encode('{"da')) } }))) as never
    const client = startHeliosLightClient({ ...CONFIG, consensusFallbackRpcs: ['https://other.example'] }, cut, () => {})
    let said: unknown
    client.provider.request({ method: 'eth_chainId' }).catch((error: unknown) => { said = error })
    await vi.advanceTimersByTimeAsync(9_000)
    expect(said).toBeUndefined()
    expect(client.cutShort?.()).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(said).toMatchObject({ failure: 'not-synced', message: CUT_SHORT_REASON, retryInMs: 60_000 })
    expect(client.cutShort?.()).toBe(true)
  })

  it('says so too when one server stops part way and the other sends nothing, but only while a short answer comes through', async () => {
    for (const online of [true, false]) {
      const helios = { request: async () => { throw new Error('never synced') }, destroy: async () => {}, waitSynced: async () => { await globalThis.fetch(`https://direct-consensus.orivon.invalid/eth/v1/beacon/light_client/bootstrap/${CHECKPOINT}`).catch(() => {}); await new Promise(() => {}) } }
      vi.mocked(createHeliosProvider).mockResolvedValue(helios as never)
      const network = (async (url: string) => {
        if (url.startsWith('https://beacon.example/')) return new Response(new ReadableStream({ start: (controller) => { controller.enqueue(new TextEncoder().encode('{"da')) } }))
        if (url.startsWith('https://rpc.example') && online) return new Response(null, { headers: { date: new Date().toUTCString() } })
        return await new Promise(() => {})
      }) as never
      const client = startHeliosLightClient({ ...CONFIG, consensusFallbackRpcs: ['https://other.example'] }, network, () => {})
      await vi.advanceTimersByTimeAsync(11_000)
      expect(client.cutShort?.()).toBe(online)
    }
  })
})
