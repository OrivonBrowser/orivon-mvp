// A test network's light client asks for a checkpoint each time it starts, the first time and every retry, and starts from the one it is
// given; the config's is what it keeps when none comes. Mainnet's client is given no way to ask and starts from its config's, always.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClientConfig } from '../../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../../service.js'
import { resetHeliosClock } from '../clock.js'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const root = (byte: string): string => `0x${byte.repeat(32)}`
const CONFIG_ROOT = root('ab')
const SEPOLIA: LightClientConfig = { executionRpcs: ['https://sepolia-rpc.example'], consensusRpc: 'https://sepolia-beacon.example', checkpoint: CONFIG_ROOT, network: 'sepolia' }
const PACE = { syncWaitMs: 8_000, startAfterMs: 0, rpcHedgeMs: 1_000, rpcAttemptTimeoutMs: 10_000 }
const SERVERS = (async () => new Response('{}')) as never

/** A Helios whose first `failures` syncs are refused as Sepolia's server refuses a checkpoint it no longer bootstraps. */
function heliosFailing (failures: number): unknown {
  const waitSynced = vi.fn<() => Promise<void>>()
  for (let i = 0; i < failures; i++) waitSynced.mockRejectedValueOnce(new Error('syncCommitteeWitness not available'))
  waitSynced.mockResolvedValue(undefined)
  return {
    request: async ({ method, params }: { method: string, params?: unknown }) => {
      if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'latest') return { number: '0x1', timestamp: '0x658c1234' }
      if (method === 'eth_getBlockByNumber') return { timestamp: '0x658c1234' }
      if (method === 'helios_getCurrentCheckpoint') return root('cd')
      throw new Error(`unexpected method in test: ${method}`)
    },
    waitSynced,
    destroy: async () => {}
  }
}

/** The checkpoints Helios was started with, in order. */
const startedFrom = (): string[] => (vi.mocked(createHeliosProvider).mock.calls as unknown as Array<[{ checkpoint: string }]>).map(([options]) => options.checkpoint)

const state = (client: LightClient): string => client.status().state

beforeEach(() => { vi.useFakeTimers() })

afterEach(() => {
  resetHeliosClock()
  vi.useRealTimers()
  vi.mocked(createHeliosProvider).mockReset()
})

describe('a light client that asks for its checkpoint', () => {
  it('starts from the checkpoint it is given, and from a new one on each retry', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(heliosFailing(2) as never)
    const given = [root('11'), root('22'), root('33')]
    const renew = vi.fn(async () => given.shift())
    const client = startHeliosLightClient(SEPOLIA, SERVERS, () => {}, 'direct', PACE, renew)
    await vi.advanceTimersByTimeAsync(0)
    expect(startedFrom()).toEqual([root('11')])
    expect(state(client)).toBe('failed')

    await vi.advanceTimersByTimeAsync(5_000)
    expect(startedFrom()).toEqual([root('11'), root('22')])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(startedFrom()).toEqual([root('11'), root('22'), root('33')])
    expect(state(client)).toBe('synced')
    expect(renew).toHaveBeenCalledTimes(3)
  })

  it('asks before Helios is started, so a slow answer is waited for and the state says the client is syncing', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(heliosFailing(0) as never)
    let answer: (value: string) => void = () => {}
    const renew = vi.fn(async () => await new Promise<string>((resolve) => { answer = resolve }))
    const client = startHeliosLightClient(SEPOLIA, SERVERS, () => {}, 'direct', PACE, renew)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(createHeliosProvider).not.toHaveBeenCalled()
    expect(state(client)).toBe('syncing')

    answer(root('44'))
    await vi.advanceTimersByTimeAsync(0)
    expect(startedFrom()).toEqual([root('44')])
    expect(state(client)).toBe('synced')
  })

  it('keeps the config\'s checkpoint when none is given', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(heliosFailing(1) as never)
    const client = startHeliosLightClient(SEPOLIA, SERVERS, () => {}, 'direct', PACE, async () => undefined)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(startedFrom()).toEqual([CONFIG_ROOT, CONFIG_ROOT])
    expect(state(client)).toBe('synced')
  })

  it('keeps the config\'s checkpoint when asking fails, and never takes a value that is not a block root', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(heliosFailing(2) as never)
    const answers = [async () => { throw new Error('the host is going away') }, async () => 'not a root', async () => root('55')]
    const client = startHeliosLightClient(SEPOLIA, SERVERS, () => {}, 'direct', PACE, async () => await (answers.shift() ?? (async () => undefined))())
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(startedFrom()).toEqual([CONFIG_ROOT, CONFIG_ROOT, root('55')])
    expect(state(client)).toBe('synced')
  })

  it('starts from the config\'s checkpoint every time when it cannot ask, as mainnet\'s client does', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(heliosFailing(1) as never)
    startHeliosLightClient({ ...SEPOLIA, network: 'mainnet' }, SERVERS, () => {}, 'direct', PACE)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(startedFrom()).toEqual([CONFIG_ROOT, CONFIG_ROOT])
  })

  it('tries again as often as the pace it was given allows, not by the longer wait mainnet\'s client works up to', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(heliosFailing(9) as never)
    startHeliosLightClient(SEPOLIA, SERVERS, () => {}, 'direct', { ...PACE, maxRetryMs: 30_000 }, async () => undefined)
    // 5, 10 and 20 s, then 30 s each: the sixth start falls at 5 + 10 + 20 + 30 + 30 s.
    await vi.advanceTimersByTimeAsync(94_000)
    expect(createHeliosProvider).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(createHeliosProvider).toHaveBeenCalledTimes(6)
  })
})
