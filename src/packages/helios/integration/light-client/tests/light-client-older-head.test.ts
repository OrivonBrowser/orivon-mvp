import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClient, LightClientConfig } from '../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import { heliosClockHeld, resetHeliosClock } from '../clock.js'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const CHECKPOINT = `0x${'ab'.repeat(32)}`
const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: CHECKPOINT }

/** A Helios that syncs at once and always gives the same block. */
const fakeHelios = () => ({
  request: async ({ method }: { method: string }) => method === 'eth_getBlockByNumber' ? { number: '0x1', timestamp: '0x658c1234' } : `0x${'cd'.repeat(32)}`,
  waitSynced: async () => {},
  destroy: async () => {}
})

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

async function synced (client: LightClient): Promise<void> {
  await vi.waitFor(() => { if (client.status().state !== 'synced') throw new Error('not synced yet') }, { timeout: 5_000 })
}

describe('startHeliosLightClient -- while only a fallback beacon server answers', () => {
  const GENESIS_MS = 1_606_824_023_000
  const FIRST = 'https://beacon.example'
  const FALLBACK = 'https://fallback.example'
  /** The first beacon server refuses and the fallback's update attests a block five minutes old; every server tells the true time. */
  const answers = async (url: string, init?: RequestInit): Promise<Response> => {
    if (init?.method === 'OPTIONS') return new Response(null, { status: 204, headers: { date: new Date(Date.now()).toUTCString() } })
    if (new URL(url).origin === FIRST) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    const slot = Math.floor((Date.now() - 5 * 60_000 - GENESIS_MS) / 12_000)
    return new Response(JSON.stringify({ data: { signature_slot: String(slot + 1), attested_header: { beacon: { slot: String(slot) } }, finality_branch: [] } }), { headers: { 'content-type': 'application/json' } })
  }
  const config = (over: Partial<LightClientConfig> = {}): LightClientConfig => ({ ...CONFIG, consensusRpc: FIRST, consensusFallbackRpcs: [FALLBACK], ...over })
  const TEST_NETWORK: LightClientConfig = { executionRpcs: ['https://sepolia-rpc.example'], consensusRpc: 'https://sepolia-beacon.example', checkpoint: CHECKPOINT, network: 'sepolia' }
  /** What Helios asks for the chain's newest block, through the name it knows the beacon server by. */
  const poll = async (lane = 'direct'): Promise<void> => { await globalThis.fetch(`https://${lane}-consensus.orivon.invalid/eth/v1/beacon/light_client/finality_update`) }

  beforeEach(() => { vi.mocked(createHeliosProvider).mockImplementation((async () => fakeHelios()) as never) })

  it('holds the clock, and lets it go when the client is given back', async () => {
    const client = startHeliosLightClient(config(), answers, () => {})
    await synced(client)
    await poll()
    expect(heliosClockHeld()).toBe(true)
    await client.stop?.()
    expect(heliosClockHeld()).toBe(false)
  })

  it('tells a test network\'s client, which runs the same build, the true time for as long as it runs', async () => {
    const mainnet = startHeliosLightClient(config(), answers, () => {})
    await synced(mainnet)
    await poll()
    const sepolia = startHeliosLightClient(TEST_NETWORK, answers, () => {})
    await synced(sepolia)
    expect(heliosClockHeld()).toBe(false)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await poll()
    expect(heliosClockHeld()).toBe(false)
    await sepolia.stop?.()
    expect(heliosClockHeld()).toBe(true)
    await mainnet.stop?.()
  })

  it('leaves the hold alone when a test network\'s client has failed and waits to try again', async () => {
    const mainnet = startHeliosLightClient(config(), answers, () => {})
    await synced(mainnet)
    vi.mocked(createHeliosProvider).mockImplementation((async () => ({ ...fakeHelios(), waitSynced: async () => { throw new Error('sync failed') } })) as never)
    const sepolia = startHeliosLightClient(TEST_NETWORK, answers, () => {})
    await vi.waitFor(() => { if (sepolia.status().state !== 'failed') throw new Error('not failed yet') }, { timeout: 5_000 })
    await poll()
    expect(heliosClockHeld()).toBe(true)
    await sepolia.stop?.()
    await mainnet.stop?.()
  })

  it.each<[string, Partial<LightClientConfig>, string]>([
    ['a person\'s own beacon server, which has none beside it', { consensusRpc: FALLBACK, consensusFallbackRpcs: [], ownServers: { execution: false, consensus: true } }, 'direct'],
    ['a test network, whatever its list', { network: 'sepolia' }, 'direct-sepolia']
  ])('holds nothing for %s', async (_what, over, lane) => {
    const client = startHeliosLightClient(config(over), answers, () => {})
    await synced(client)
    await poll(lane)
    expect(heliosClockHeld()).toBe(false)
    await client.stop?.()
  })
})
