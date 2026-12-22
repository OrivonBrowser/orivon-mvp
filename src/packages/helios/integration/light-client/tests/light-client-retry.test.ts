import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClient, LightClientConfig } from '../protocol.js'
import { RETRY_GAP_MS, SYNC_WAIT_MS, startHeliosLightClient } from '../light-client.js'
import { resetHeliosClock } from '../clock.js'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }

/** A Helios client that is synced as soon as it is asked, with a head and a chain id. */
function fakeHelios (): { request: (args: { method: string }) => Promise<unknown>, waitSynced: () => Promise<void>, destroy: () => Promise<void> } {
  return {
    request: async ({ method }) => method === 'eth_chainId' ? '0x1' : { number: '0x1', timestamp: '0x658c1234' },
    waitSynced: async () => {},
    destroy: async () => {}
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
  Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
})

async function synced (client: LightClient): Promise<void> {
  await vi.waitFor(() => { if (client.status().state !== 'synced') throw new Error('not synced yet') }, { timeout: 5_000 })
}

describe('startHeliosLightClient -- a read that finds it syncing or failed', () => {
  /** A client whose every start fails until `up`. */
  function failing (): { client: LightClient, up: () => void, starts: () => number } {
    let up = false
    vi.mocked(createHeliosProvider).mockImplementation(async () => {
      if (!up) throw new Error('no network')
      return fakeHelios() as never
    })
    const client = startHeliosLightClient(CONFIG, (async () => new Response('{}')) as never, () => {})
    return { client, up: () => { up = true }, starts: () => vi.mocked(createHeliosProvider).mock.calls.length }
  }
  /** Far enough in for the next scheduled attempt to be 40 s away. */
  async function backedOff (starts: () => number): Promise<void> {
    await vi.advanceTimersByTimeAsync(35_100)
    expect(starts()).toBe(4)
  }

  it('tries again at once, and waits for that attempt, when the last one ended a while ago', async () => {
    const { client, up, starts } = failing()
    await backedOff(starts)
    up()
    await vi.advanceTimersByTimeAsync(RETRY_GAP_MS + 100)
    expect(starts()).toBe(4)
    const answer = client.provider.request({ method: 'eth_chainId' })
    await vi.advanceTimersByTimeAsync(100)
    await expect(answer).resolves.toBe('0x1')
    expect(starts()).toBe(5)
  })

  it('does not try again for a read right after a failed attempt', async () => {
    const { client, starts } = failing()
    await backedOff(starts)
    const refused = client.provider.request({ method: 'eth_chainId' }).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(10)
    expect(await refused).toMatchObject({ failure: 'not-synced' })
    expect(starts()).toBe(4)
  })

  it('tries again at once when the computer comes back online', async () => {
    const { client, up, starts } = failing()
    await backedOff(starts)
    up()
    client.retryNow?.(true)
    await synced(client)
    expect(starts()).toBe(5)
  })

  it('answers a waiting read as soon as the attempt fails, not after the whole wait', async () => {
    const { client, starts } = failing()
    await backedOff(starts)
    await vi.advanceTimersByTimeAsync(RETRY_GAP_MS + 100)
    let outcome: string | undefined
    void client.provider.request({ method: 'eth_chainId' }).catch((error: unknown) => { outcome = (error as { failure: string }).failure })
    await vi.advanceTimersByTimeAsync(100)
    expect(outcome).toBe('not-synced')
  })

  it('fails a wait that ends with no sync', async () => {
    const helios = fakeHelios()
    helios.waitSynced = async () => await new Promise<void>(() => {})
    vi.mocked(createHeliosProvider).mockResolvedValue(helios as never)
    const client = startHeliosLightClient(CONFIG, (async () => new Response('{}')) as never, () => {})
    const waited = client.provider.request({ method: 'eth_chainId' }).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS + 100)
    expect(await waited).toMatchObject({ failure: 'not-synced' })
  })
})
