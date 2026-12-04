import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { startHeliosLightClient } from '../../../../protocols/verifier-host/light-client/light-client.js'
import type { FromHost, LightClientConfig } from '../../../../protocols/verifier-host/protocol.js'
import mainnetShipped from '../../../../main/verifier/mainnet-checkpoint.json'
import sepoliaShipped from '../../../../main/verifier/sepolia-checkpoint.json'
import { createChainSource } from '../chain-source.js'
import { storedCheckpoints } from '../checkpoints.js'
import { ServersWaiting, effectiveServers } from '../servers.js'
import type { ServerSettings } from '../servers.js'
import { DEFAULT_ENDPOINTS } from '../../../../main/verifier/endpoints.js'

const SHIPPED = mainnetShipped as { root: string, timestamp: number }
const NOW = (SHIPPED.timestamp + 60 * 60) * 1000
const HEX_ROOT = `0x${'ab'.repeat(32)}`

function memory (): Pick<Storage, 'getItem' | 'setItem'> & { readonly values: Map<string, string> } {
  const values = new Map<string, string>()
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}

interface Started { config: LightClientConfig, report: (message: FromHost) => void, requests: string[], stopped: number }

function standIn (): { start: typeof startHeliosLightClient, started: Started[] } {
  const started: Started[] = []
  const start = ((config: LightClientConfig, _fetch: unknown, report: (message: FromHost) => void) => {
    const entry: Started = { config, report, requests: [], stopped: 0 }
    started.push(entry)
    return {
      provider: { request: async (args: { method: string }) => { entry.requests.push(args.method); return '0x1' } },
      serverReads: { request: async () => '0x2' },
      status: () => ({ state: 'off' as const }),
      stop: async () => { entry.stopped++ }
    }
  }) as unknown as typeof startHeliosLightClient
  return { start, started }
}

const never = async (): Promise<Response> => { throw new TypeError('no network in this test') }

describe('the source of one network in the page', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('starts nothing until the first call, and then starts one client from the checkpoint the release ships, with Orivon\'s servers', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start })
    expect(started).toEqual([])
    expect(source.status()).toEqual({ state: 'starting' })
    await source.provider.request({ method: 'eth_blockNumber' })
    await source.provider.request({ method: 'eth_chainId' })
    expect(started).toHaveLength(1)
    expect(started[0]?.config).toMatchObject({ checkpoint: SHIPPED.root, consensusRpc: expect.stringMatching(/^https:\/\//) as string })
    expect(started[0]?.config.network).toBeUndefined()
    expect(started[0]?.config.executionRpcs.every((server) => server.startsWith('https://'))).toBe(true)
    expect(started[0]?.requests).toEqual(['eth_blockNumber', 'eth_chainId'])
  })

  it('keeps the newest checkpoint the client reports, and starts the next client from it', async () => {
    const { start, started } = standIn()
    const store = storedCheckpoints(memory())
    const source = createChainSource({ network: 'mainnet', fetch: never, store, now: () => NOW, start, idleMs: 1000 })
    await source.provider.request({ method: 'eth_blockNumber' })
    started[0]?.report({ type: 'checkpoint', root: HEX_ROOT, timestamp: SHIPPED.timestamp + 1800 })
    await vi.advanceTimersByTimeAsync(1500)
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started).toHaveLength(2)
    expect(started[1]?.config.checkpoint).toBe(HEX_ROOT)
  })

  it('gives the client back after it has been idle, and starts another at the next call', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, idleMs: 1000 })
    await source.provider.request({ method: 'eth_blockNumber' })
    await vi.advanceTimersByTimeAsync(900)
    await source.provider.request({ method: 'eth_blockNumber' })
    await vi.advanceTimersByTimeAsync(900)
    expect(started[0]?.stopped).toBe(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(started[0]?.stopped).toBe(1)
    expect(source.status()).toEqual({ state: 'off' })
    await source.servers?.request({ method: 'eth_getLogs' })
    expect(started).toHaveLength(2)
  })

  it('reports the state its client reports', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start })
    await source.provider.request({ method: 'eth_blockNumber' })
    started[0]?.report({ type: 'status', status: { state: 'synced', block: 7, at: 1 } })
    expect(source.status()).toEqual({ state: 'synced', block: 7, at: 1 })
  })

  it('does not start a client when no checkpoint is recent and none can be fetched, says why, and tries again at the next call', async () => {
    const { start, started } = standIn()
    const late = (SHIPPED.timestamp + 365 * 24 * 3600) * 1000
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => late, start })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(started).toEqual([])
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
  })

  it('starts a test network\'s client for its own network, from a fresh checkpoint asked of the beacon servers and the release\'s when they cannot be reached', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'sepolia', fetch: never, store: storedCheckpoints(memory()), now: () => ((sepoliaShipped as { timestamp: number }).timestamp + 3600) * 1000, start })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config.network).toBe('sepolia')
  })
})

describe('the servers of Ethereum\'s client, read at each start', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const own: ServerSettings = { choice: 'custom', rpcs: 'https://rpc.example.com/key', beacon: 'https://beacon.example.com', pending: [] }

  it('starts the client on the person\'s servers, tells it they are the person\'s, and asks only the person\'s beacon server for a checkpoint that is too old', async () => {
    const { start, started } = standIn()
    const asked: string[] = []
    const fetch = async (url: string): Promise<Response> => { asked.push(url); throw new TypeError('no network in this test') }
    const late = (SHIPPED.timestamp + 365 * 24 * 3600) * 1000
    const source = createChainSource({ network: 'mainnet', fetch, store: storedCheckpoints(memory()), now: () => late, start, servers: async () => effectiveServers(own, DEFAULT_ENDPOINTS) })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((url) => url.startsWith('https://beacon.example.com'))).toBe(true)
    const early = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers: async () => effectiveServers(own, DEFAULT_ENDPOINTS) })
    await early.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config).toMatchObject({ executionRpcs: ['https://rpc.example.com/key'], consensusRpc: 'https://beacon.example.com', ownServers: { execution: true, consensus: true } })
  })

  it('asks Orivon\'s servers and says nothing of ownership for the choice of Orivon\'s servers', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers: async () => effectiveServers({ ...own, choice: 'orivon' }, DEFAULT_ENDPOINTS) })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config.executionRpcs).toEqual(DEFAULT_ENDPOINTS.executionRpcs)
    expect(started[0]?.config.ownServers).toBeUndefined()
  })

  it('starts no client and answers unavailable with the words, never on Orivon\'s servers, while the servers wait, and asks again at the next call', async () => {
    const { start, started } = standIn()
    let waiting = true
    const servers = vi.fn(async () => {
      if (waiting) throw new ServersWaiting('the carry of your servers is not finished')
      return effectiveServers(own, DEFAULT_ENDPOINTS)
    })
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toMatchObject({ failure: 'unavailable', message: 'the carry of your servers is not finished' })
    expect(started).toEqual([])
    waiting = false
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(servers).toHaveBeenCalledTimes(2)
    expect(started).toHaveLength(1)
  })

  it('reads the servers again after the client was given back, so a changed choice reaches the next client, and gives the client back at once on release', async () => {
    const { start, started } = standIn()
    let settings: ServerSettings = own
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers: async () => effectiveServers(settings, DEFAULT_ENDPOINTS) })
    await source.provider.request({ method: 'eth_blockNumber' })
    settings = { ...own, rpcs: 'https://other.example.com' }
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started).toHaveLength(1)
    source.release()
    await vi.advanceTimersByTimeAsync(0)
    expect(started[0]?.stopped).toBe(1)
    expect(source.status()).toEqual({ state: 'off' })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started).toHaveLength(2)
    expect(started[1]?.config.executionRpcs).toEqual(['https://other.example.com'])
  })

  it('leaves a test network\'s client on that network\'s own servers', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'sepolia', fetch: never, store: storedCheckpoints(memory()), now: () => ((sepoliaShipped as { timestamp: number }).timestamp + 3600) * 1000, start })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started).toHaveLength(1)
    expect(started[0]?.config.ownServers).toBeUndefined()
    expect(started[0]?.config.executionRpcs).not.toEqual(DEFAULT_ENDPOINTS.executionRpcs)
  })
})
