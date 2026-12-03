import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResolutionError } from '../../resolution/records.js'
import type { CheckpointAsker } from '../checkpoint-asker.js'
import { GNOSIS_SYNC_WAIT_MS, GNOSIS_TUNNEL_REASON, gnosisSources } from '../gnosis-source.js'
import type { CheckpointRenewal } from '../light-client/light-client.js'
import { DIRECT_LIGHT_CLIENT_PACE } from '../pace.js'
import type { LightClientPace } from '../pace.js'
import { GNOSIS_IDLE_MS, GNOSIS_OFF_REASON } from '../protocol.js'
import type { FromHost, HostConfig, LightClientConfig, LightClientState, TunnelRoute } from '../protocol.js'
import type { HostDeps, LightClient } from '../service.js'

const CLIENT: LightClientConfig = {
  executionRpcs: ['https://gnosis-rpc.example'],
  consensusRpc: 'https://gnosis-beacon.example',
  checkpoint: `0x${'00'.repeat(32)}`,
  network: 'gnosis',
  build: { directory: '/build', files: [] }
}
const CONFIG = { gnosis: { client: CLIENT } } as unknown as HostConfig
const TUNNEL: TunnelRoute = 'nym'
const SYNCED: LightClientState = { state: 'synced', block: 7, at: 1, since: 0 } as unknown as LightClientState

interface Started {
  readonly config: LightClientConfig
  readonly report: (message: FromHost) => void
  readonly pace: LightClientPace | undefined
  readonly renewal: CheckpointRenewal | undefined
  readonly client: LightClient
  readonly stop: ReturnType<typeof vi.fn<() => Promise<void>>>
  readonly request: ReturnType<typeof vi.fn<(args: { method: string }) => Promise<unknown>>>
}

function world (answer: (method: string) => Promise<unknown> = async () => '0x64'): { deps: HostDeps, started: Started[], posted: FromHost[], asked: string[], checkpoints: CheckpointAsker } {
  const started: Started[] = []
  const posted: FromHost[] = []
  const asked: string[] = []
  const deps = {
    fetch: vi.fn(),
    localFetch: undefined,
    post: (message: FromHost) => { posted.push(message) },
    startLightClient: (config: LightClientConfig, _fetch: unknown, report: (message: FromHost) => void, _route: unknown, pace?: LightClientPace, renewal?: CheckpointRenewal) => {
      const stop = vi.fn<() => Promise<void>>(async () => {})
      const request = vi.fn<(args: { method: string }) => Promise<unknown>>(async ({ method }) => await answer(method))
      const client: LightClient = { provider: { request } as never, serverReads: { request } as never, status: () => SYNCED, stop }
      started.push({ config, report, pace, renewal, client, stop, request })
      return client
    }
  } as unknown as HostDeps
  const checkpoints: CheckpointAsker = { ask: async (network) => { asked.push(network); return `0x${'cd'.repeat(32)}` }, reply: () => {} }
  return { deps, started, posted, asked, checkpoints }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const read = async (source: ReturnType<ReturnType<typeof gnosisSources>>): Promise<unknown> => await source.provider.request({ method: 'eth_chainId' })

describe('the source of Gnosis Chain', () => {
  it('starts no client until something reads the chain, and answers `off` before', () => {
    const { deps, started, checkpoints } = world()
    const source = gnosisSources(CONFIG, deps, checkpoints)(undefined)
    expect(started).toHaveLength(0)
    expect(source.status()).toEqual({ state: 'off' })
  })

  it('starts the client at the first read with the servers and files of its config, and waits for it within the read', async () => {
    const { deps, started, checkpoints } = world()
    const source = gnosisSources(CONFIG, deps, checkpoints)(undefined)
    expect(await read(source)).toBe('0x64')
    expect(started).toHaveLength(1)
    expect(started[0]?.config).toBe(CLIENT)
    expect(started[0]?.pace).toEqual({ ...DIRECT_LIGHT_CLIENT_PACE, syncWaitMs: GNOSIS_SYNC_WAIT_MS, startAfterMs: 0, maxRetryMs: 30_000, releaseOnFailure: true })
    expect(started[0]?.request).toHaveBeenCalledWith({ method: 'eth_chainId' })
  })

  it('has one client for every read, and for every route that asks the direct one', async () => {
    const { deps, started, checkpoints } = world()
    const sourceOf = gnosisSources(CONFIG, deps, checkpoints)
    await read(sourceOf(undefined))
    await read(sourceOf(undefined))
    expect(started).toHaveLength(1)
  })

  it('asks main for a checkpoint each time the client starts, as Gnosis Chain, and never reads one from the config', async () => {
    const { deps, started, asked, checkpoints } = world()
    await read(gnosisSources(CONFIG, deps, checkpoints)(undefined))
    expect(await started[0]?.renewal?.()).toBe(`0x${'cd'.repeat(32)}`)
    expect(asked).toEqual(['gnosis'])
  })

  it('tells main what the client is doing, as the status of Gnosis Chain and not of the Ethereum client', async () => {
    const { deps, started, posted, checkpoints } = world()
    await read(gnosisSources(CONFIG, deps, checkpoints)(undefined))
    started[0]?.report({ type: 'status', status: SYNCED })
    started[0]?.report({ type: 'checkpoint', root: '0x', timestamp: 1 })
    expect(posted).toEqual([{ type: 'gnosis-status', status: SYNCED }])
  })

  it('stops the client and says it is off once no read has come for the idle time, and starts a new one at the next read', async () => {
    const { deps, started, posted, checkpoints } = world()
    const source = gnosisSources(CONFIG, deps, checkpoints)(undefined)
    await read(source)
    await vi.advanceTimersByTimeAsync(GNOSIS_IDLE_MS - 1)
    expect(started[0]?.stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(started[0]?.stop).toHaveBeenCalledTimes(1)
    expect(posted).toContainEqual({ type: 'gnosis-status', status: { state: 'off' } })
    expect(source.status()).toEqual({ state: 'off' })
    await read(source)
    expect(started).toHaveLength(2)
  })

  it('counts the idle time from the last read, not from the start', async () => {
    const { deps, started, checkpoints } = world()
    const source = gnosisSources(CONFIG, deps, checkpoints)(undefined)
    await read(source)
    await vi.advanceTimersByTimeAsync(GNOSIS_IDLE_MS - 1000)
    await read(source)
    await vi.advanceTimersByTimeAsync(GNOSIS_IDLE_MS - 1000)
    expect(started[0]?.stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(started[0]?.stop).toHaveBeenCalledTimes(1)
  })

  it('keeps the client while a read is still waiting for it, and counts the idle time from when that read ends', async () => {
    let release: () => void = () => {}
    const { deps, started, checkpoints } = world(async () => await new Promise((resolve) => { release = () => { resolve('0x64') } }))
    const source = gnosisSources(CONFIG, deps, checkpoints)(undefined)
    const pending = read(source)
    await vi.advanceTimersByTimeAsync(GNOSIS_IDLE_MS * 3)
    expect(started[0]?.stop).not.toHaveBeenCalled()
    release()
    await pending
    await vi.advanceTimersByTimeAsync(GNOSIS_IDLE_MS - 1)
    expect(started[0]?.stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(started[0]?.stop).toHaveBeenCalledTimes(1)
  })

  it('starts the idle time after a read that failed, too', async () => {
    const { deps, started, checkpoints } = world(async () => { throw new ResolutionError('unavailable', 'the light client has not synced') })
    const source = gnosisSources(CONFIG, deps, checkpoints)(undefined)
    await expect(read(source)).rejects.toThrow('the light client has not synced')
    await vi.advanceTimersByTimeAsync(GNOSIS_IDLE_MS)
    expect(started[0]?.stop).toHaveBeenCalledTimes(1)
  })

  it('follows no offchain lookup', async () => {
    const { deps, checkpoints } = world()
    await expect(gnosisSources(CONFIG, deps, checkpoints)(undefined).ccipRequest({} as never, new AbortController().signal)).rejects.toThrow('Gnosis Chain follows no offchain lookup')
  })

  describe('when it cannot be read', () => {
    it('says so with no config at all', async () => {
      const { deps, started, checkpoints } = world()
      await expect(read(gnosisSources({} as HostConfig, deps, checkpoints)(undefined))).rejects.toThrow(GNOSIS_OFF_REASON)
      expect(started).toHaveLength(0)
    })

    it('says why the config holds no client (switched off, or files that are not the pinned ones), and starts nothing', async () => {
      const { deps, started, checkpoints } = world()
      const config = { gnosis: { off: 'index.js is not the file this build pins' } } as unknown as HostConfig
      const failure = await read(gnosisSources(config, deps, checkpoints)(undefined)).catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(ResolutionError)
      expect((failure as ResolutionError).failure).toBe('unavailable')
      expect((failure as ResolutionError).message).toBe('index.js is not the file this build pins')
      expect(started).toHaveLength(0)
    })

    it('answers a website of a tunnel\'s profile that the chain is read outside a tunnel only, and starts nothing', async () => {
      const { deps, started, checkpoints } = world()
      await expect(read(gnosisSources(CONFIG, deps, checkpoints)(TUNNEL))).rejects.toThrow(GNOSIS_TUNNEL_REASON)
      expect(started).toHaveLength(0)
    })

    it('does not start a client whose servers the host may not reach, and says so without an address', async () => {
      const { deps, started, checkpoints } = world()
      const config = { gnosis: { client: { ...CLIENT, executionRpcs: ['http://gnosis-rpc.example/KEY-0123456789abcdef'] } } } as unknown as HostConfig
      const failure = await read(gnosisSources(config, deps, checkpoints)(undefined)).catch((error: unknown) => error)
      expect((failure as Error).message).toContain('the Gnosis Chain servers cannot be used')
      expect((failure as Error).message).not.toContain('0123456789abcdef')
      expect(started).toHaveLength(0)
    })
  })
})
