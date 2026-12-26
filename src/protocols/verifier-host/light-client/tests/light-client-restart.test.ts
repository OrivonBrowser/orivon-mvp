import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClientConfig } from '../../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import { resetHeliosClock } from '../clock.js'
import type { LightClient } from '../../service.js'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const CHECKPOINT = `0x${'ab'.repeat(32)}`
const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: CHECKPOINT }

interface HeadAnswer { readonly number: string, readonly timestamp: string }

/** A fake Helios client whose head answer is swapped out mid-test via
 * `behavior.head`, so a test can move from "synced" to "every refresh
 * fails" without recreating the client. */
function fakeHelios (): { request: (args: { method: string, params?: unknown }) => Promise<unknown>, waitSynced: () => Promise<void>, destroy: () => Promise<void>, behavior: { head: () => HeadAnswer, destroyed: boolean } } {
  const behavior = { head: (): HeadAnswer => ({ number: '0x1', timestamp: '0x658c1234' }), destroyed: false }
  return {
    request: async ({ method, params }) => {
      if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'latest') return behavior.head()
      if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'finalized') return { timestamp: '0x658c1234' }
      if (method === 'helios_getCurrentCheckpoint') return `0x${'cd'.repeat(32)}`
      if (method === 'eth_chainId') return '0x1' // an arbitrary passthrough call, for provider.request()'s own tests
      throw new Error(`unexpected method in test: ${method}`)
    },
    waitSynced: async () => {},
    destroy: async () => { behavior.destroyed = true },
    behavior
  }
}

const originalFetch = globalThis.fetch
const originalWebSocket = globalThis.WebSocket

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  resetHeliosClock()
  vi.useRealTimers()
  vi.mocked(createHeliosProvider).mockReset()
  globalThis.fetch = originalFetch
  // eslint-disable-next-line @typescript-eslint/no-extra-non-null-assertion
  Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
})

async function synced (client: LightClient): Promise<void> {
  await vi.waitFor(() => { if (client.status().state !== 'synced') throw new Error('not synced yet') }, { timeout: 5_000 })
}

describe('startHeliosLightClient -- a client that stops following the chain', () => {
  it('a client whose head reads have failed for minutes is replaced by a new one, from the checkpoint it last proved', async () => {
    const stalled = fakeHelios()
    const fresh = fakeHelios()
    vi.setSystemTime(0x658c1234 * 1000)
    vi.mocked(createHeliosProvider).mockResolvedValueOnce(stalled as never).mockResolvedValue(fresh as never)
    const client = startHeliosLightClient(CONFIG, (async () => new Response('{}')) as never, () => {})
    await synced(client)
    await vi.advanceTimersByTimeAsync(1_000) // the checkpoint is read after the first sync

    stalled.behavior.head = () => { throw new Error('too far behind') }
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    expect(createHeliosProvider).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    await synced(client)

    expect(createHeliosProvider).toHaveBeenCalledTimes(2)
    expect(stalled.behavior.destroyed).toBe(true)
    expect(vi.mocked(createHeliosProvider).mock.calls[1]?.[0]).toMatchObject({ checkpoint: `0x${'cd'.repeat(32)}` })
    await expect(client.provider.request({ method: 'eth_chainId' })).resolves.toBeDefined()
  })

  it('a client whose checkpoint is past the age a start accepts is not replaced on it', async () => {
    const stalled = fakeHelios()
    vi.setSystemTime(0x658c1234 * 1000)
    vi.mocked(createHeliosProvider).mockResolvedValue(stalled as never)
    const report = vi.fn()
    const client = startHeliosLightClient(CONFIG, (async () => new Response('{}')) as never, report)
    await synced(client)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(report).not.toHaveBeenCalledWith({ type: 'checkpoint-aged' })

    stalled.behavior.head = () => { throw new Error('too far behind') }
    vi.setSystemTime(0x658c1234 * 1000 + 15 * 24 * 60 * 60_000)
    await vi.advanceTimersByTimeAsync(10 * 60_000)

    expect(createHeliosProvider).toHaveBeenCalledTimes(1)
    expect(stalled.behavior.destroyed).toBe(false)
    expect(report).toHaveBeenCalledWith({ type: 'checkpoint-aged' })
  })
})
