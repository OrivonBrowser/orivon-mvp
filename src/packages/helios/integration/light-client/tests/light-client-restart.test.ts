import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClientConfig } from '../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import { resetHeliosClock } from '../clock.js'
import { NoRecentCheckpoint } from '../helios-errors.js'
import type { LightClient } from '../protocol.js'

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
  const NEWER = `0x${'cd'.repeat(32)}`
  const servers = (async () => new Response('{}')) as never

  it('is replaced by a new one once its head reads have failed for minutes, from the checkpoint it is given then', async () => {
    const stalled = fakeHelios()
    const fresh = fakeHelios()
    vi.setSystemTime(0x658c1234 * 1000)
    vi.mocked(createHeliosProvider).mockResolvedValueOnce(stalled as never).mockResolvedValue(fresh as never)
    let newest: string | undefined
    const client = startHeliosLightClient(CONFIG, servers, (message) => { if (message.type === 'checkpoint') newest = message.root }, 'direct', undefined, async () => newest)
    await synced(client)
    await vi.advanceTimersByTimeAsync(1_000) // the checkpoint is read after the first sync

    stalled.behavior.head = () => { throw new Error('too far behind') }
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    expect(createHeliosProvider).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    await synced(client)

    expect(createHeliosProvider).toHaveBeenCalledTimes(2)
    expect(stalled.behavior.destroyed).toBe(true)
    expect(vi.mocked(createHeliosProvider).mock.calls.map(([options]) => (options as { checkpoint: string }).checkpoint)).toEqual([CHECKPOINT, NEWER])
    await expect(client.provider.request({ method: 'eth_chainId' })).resolves.toBeDefined()
  })

  it('is not started again on a checkpoint past its age: it fails in words and starts once a recent one is had', async () => {
    const stalled = fakeHelios()
    vi.setSystemTime(0x658c1234 * 1000)
    vi.mocked(createHeliosProvider).mockResolvedValueOnce(stalled as never).mockResolvedValue(fakeHelios() as never)
    let renew = async (): Promise<string | undefined> => undefined
    const client = startHeliosLightClient(CONFIG, servers, () => {}, 'direct', undefined, async () => await renew())
    await synced(client)

    renew = async () => { throw new NoRecentCheckpoint('Ethereum mainnet') }
    vi.setSystemTime(0x658c1234 * 1000 + 15 * 24 * 60 * 60_000)
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(createHeliosProvider).toHaveBeenCalledTimes(1)
    expect(client.status()).toMatchObject({ state: 'failed', reason: 'no recent Ethereum mainnet checkpoint could be fetched' })

    renew = async () => NEWER
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await synced(client)
    expect(vi.mocked(createHeliosProvider).mock.calls[1]?.[0]).toMatchObject({ checkpoint: NEWER })
  })
})
