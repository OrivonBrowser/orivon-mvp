import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIRECT_LIGHT_CLIENT_PACE } from '../pace.js'
import type { LightClientConfig } from '../protocol.js'
import { CLIENT_FACTORIES } from '../client-factories.js'
import type { ClientFactory, ClientOptions, Helios } from '../client-factories.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../protocol.js'
import { heliosClockLead, resetHeliosClock } from '../clock.js'

// See light-client.test.ts for why Helios is mocked. The host has no client of its own for Gnosis Chain (the table holds none; the Helios package's page starts it), so each test plugs a fake into the table, which gets back what it held after.
vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const CHECKPOINT = `0x${'ab'.repeat(32)}`
const FRESH = `0x${'cd'.repeat(32)}`
const GNOSIS: LightClientConfig = { executionRpcs: ['https://gnosis-rpc.example'], consensusRpc: 'https://gnosis-beacon.example', checkpoint: CHECKPOINT, network: 'gnosis' }
const MAINNET: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: CHECKPOINT }

function fakeHelios (): Helios {
  return {
    request: async ({ method, params }) => {
      if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'latest') return { number: '0x1', timestamp: '0x658c1234' }
      if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'finalized') return { timestamp: '0x658c1234' }
      if (method === 'helios_getCurrentCheckpoint') return `0x${'ef'.repeat(32)}`
      throw new Error(`unexpected method in test: ${method}`)
    },
    waitSynced: async () => {},
    destroy: async () => {}
  }
}

const table = CLIENT_FACTORIES as unknown as Record<string, ClientFactory | undefined>
const shipped = table.gnosis
const originalFetch = globalThis.fetch
const originalWebSocket = globalThis.WebSocket

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  table.gnosis = shipped
  resetHeliosClock()
  vi.useRealTimers()
  vi.mocked(createHeliosProvider).mockReset()
  globalThis.fetch = originalFetch
  Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
})

const settled = async (client: LightClient, state: 'synced' | 'failed'): Promise<void> => {
  await vi.waitFor(() => { if (client.status().state !== state) throw new Error(`not ${state} yet`) }, { timeout: 5_000 })
}
const plugIn = (): ReturnType<typeof vi.fn<ClientFactory>> => {
  const factory = vi.fn<ClientFactory>(async () => fakeHelios())
  table.gnosis = factory
  return factory
}
const answerWith = (id: string): Response => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: id }))

describe('startHeliosLightClient -- Gnosis Chain', () => {
  it('does not start where this build has no client for the chain, and says which chain', () => {
    table.gnosis = undefined
    expect(() => startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)).toThrow('this build has no light client for Gnosis Chain')
    expect(createHeliosProvider).not.toHaveBeenCalled()
  })

  it('starts from a fresh root after a gap longer than a checkpoint may be old, at the first read, and goes on with its client after a shorter one', async () => {
    const factory = plugIn()
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)
    await settled(client, 'synced')
    const block = async (): Promise<unknown> => await client.provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] })
    // A computer asleep: the system clock goes on and no timer runs.
    vi.setSystemTime(Date.now() + 9 * 60 * 60_000)
    await expect(block()).resolves.toBeDefined()
    expect(factory).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000)
    const read = block()
    await vi.advanceTimersByTimeAsync(100)
    await expect(read).resolves.toBeDefined()
    expect(factory).toHaveBeenCalledTimes(2)
    await client.stop?.()
  })

  it('starts from a fresh root at the refresh after such a gap, with no read', async () => {
    const factory = plugIn()
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)
    await settled(client, 'synced')
    vi.setSystemTime(Date.now() + 11 * 60 * 60_000)
    await vi.advanceTimersByTimeAsync(60_000 + 100)
    await settled(client, 'synced')
    expect(factory).toHaveBeenCalledTimes(2)
    await client.stop?.()
  })

  it('gives its client lane names of its own, so it and the mainnet client of one route are told apart', async () => {
    const factory = plugIn()
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const gnosisFetch = vi.fn(async () => new Response('"gnosis"'))
    const mainnetFetch = vi.fn(async () => new Response('"mainnet"'))
    const gnosis = startHeliosLightClient(GNOSIS, gnosisFetch as never, () => {}, 'direct', undefined, async () => FRESH)
    const mainnet = startHeliosLightClient(MAINNET, mainnetFetch as never, () => {})
    await settled(gnosis, 'synced')
    await settled(mainnet, 'synced')
    const [given] = factory.mock.calls[0] as [ClientOptions]
    expect(given).toEqual({ executionRpc: 'https://direct-gnosis-execution.orivon.invalid', consensusRpc: 'https://direct-gnosis-consensus.orivon.invalid', checkpoint: FRESH })
    const names = (vi.mocked(createHeliosProvider).mock.calls[0] as unknown as [ClientOptions])[0]
    expect(names.consensusRpc).toBe('https://direct-consensus.orivon.invalid')
    // Each lane's requests leave by its own client's fetch, to its own client's servers.
    expect(await (await globalThis.fetch(new Request(`${given.consensusRpc}/eth/v1/beacon/headers/finalized`))).text()).toBe('"gnosis"')
    expect(gnosisFetch).toHaveBeenCalledWith('https://gnosis-beacon.example/eth/v1/beacon/headers/finalized', expect.anything())
    expect(await (await globalThis.fetch(new Request(`${names.consensusRpc}/eth/v1/beacon/headers/finalized`))).text()).toBe('"mainnet"')
    expect(mainnetFetch).toHaveBeenCalledWith('https://beacon.example/eth/v1/beacon/headers/finalized', expect.anything())
  })

  it('allows for a computer whose clock is behind with a lead of its own, which the mainnet client never reads', async () => {
    const helios = fakeHelios()
    helios.waitSynced = vi.fn().mockRejectedValueOnce(new Error('sync failed: invalid timestamp')).mockResolvedValue(undefined)
    table.gnosis = vi.fn<ClientFactory>(async () => helios)
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const serversAhead = (async () => new Response(null, { headers: { date: new Date(Date.now() + 90_000).toUTCString() } })) as never
    const gnosis = startHeliosLightClient(GNOSIS, serversAhead, () => {}, 'direct', undefined, async () => FRESH)
    const mainnet = startHeliosLightClient(MAINNET, (async () => answerWith('0x1')) as never, () => {})
    await settled(gnosis, 'synced')
    await settled(mainnet, 'synced')
    expect(heliosClockLead('gnosis')).toBeGreaterThan(88_000)
    expect(heliosClockLead('gnosis')).toBeLessThan(92_000)
    expect(heliosClockLead()).toBe(0)
    expect(gnosis.status()).toMatchObject({ state: 'synced', clockLeadMs: heliosClockLead('gnosis') })
    expect(mainnet.status()).not.toHaveProperty('clockLeadMs')
  })

  it('starts from the checkpoint it is given for the attempt, not the one the host was configured with', async () => {
    const factory = plugIn()
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)
    await settled(client, 'synced')
    expect(factory.mock.calls[0]?.[0].checkpoint).toBe(FRESH)
  })

  it('does not start from the host\'s checkpoint when none can be given: Gnosis ships none, and the host\'s may have aged out', async () => {
    const factory = plugIn()
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => undefined)
    await settled(client, 'failed')
    expect(client.status()).toMatchObject({ state: 'failed', reason: 'no recent Gnosis Chain checkpoint could be fetched' })
    expect(factory).not.toHaveBeenCalled()
  })

  it('answers a read that waits for the first sync with the reason at once when the start fails, and tries again behind it', async () => {
    const factory = plugIn()
    let asked = 0
    const renewal = async (): Promise<string | undefined> => (++asked === 1 ? undefined : FRESH)
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', { ...DIRECT_LIGHT_CLIENT_PACE, syncWaitMs: 20_000, startAfterMs: 0 }, renewal)
    const read = client.provider.request({ method: 'eth_blockNumber' }).catch((error: unknown) => error)
    expect(String(await read)).toContain('Helios failed: no recent Gnosis Chain checkpoint could be fetched')
    expect(factory).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5_000)
    await settled(client, 'synced')
    expect(factory).toHaveBeenCalledTimes(1)
  })

  it('still starts a mainnet client from the host\'s checkpoint when the renewal gives none', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const client = startHeliosLightClient(MAINNET, (async () => answerWith('0x1')) as never, () => {}, 'direct', undefined, async () => undefined)
    await settled(client, 'synced')
    expect((vi.mocked(createHeliosProvider).mock.calls[0] as unknown as [{ checkpoint: string }])[0].checkpoint).toBe(CHECKPOINT)
  })

  describe('with a consensus server the person named', () => {
    const OWN_BEACON: LightClientConfig = { ...GNOSIS, consensusRpc: 'https://own-beacon.example/KEY-0123456789abcdef', ownServers: { execution: false, consensus: true } }

    it('fails when that server gave no checkpoint, says it was theirs, and starts from nothing else', async () => {
      const factory = plugIn()
      const client = startHeliosLightClient(OWN_BEACON, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => undefined)
      await settled(client, 'failed')
      expect(client.status()).toMatchObject({ state: 'failed', reason: 'the consensus server named for Gnosis Chain could not give a recent checkpoint', ownServersFailed: true })
      expect(JSON.stringify(client.status())).not.toContain('own-beacon')
      expect(factory).not.toHaveBeenCalled()
    })

    it('starts from the checkpoint that server gave', async () => {
      const factory = plugIn()
      const client = startHeliosLightClient(OWN_BEACON, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)
      await settled(client, 'synced')
      expect(factory.mock.calls[0]?.[0].checkpoint).toBe(FRESH)
    })

    it('does not put the failure on a server of theirs when they named none', async () => {
      plugIn()
      const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => undefined)
      await settled(client, 'failed')
      expect(client.status()).not.toHaveProperty('ownServersFailed')
    })
  })

  describe('with servers the person named', () => {
    const A = 'https://gnosis.example/v1/FAKE-KEY-0123456789abcdef'
    const B = 'https://b.gnosis-rpc.example'
    const OWN: LightClientConfig = { ...GNOSIS, executionRpcs: [A, B], ownServers: { execution: true, consensus: false } }

    it('keeps a server that says it is Gnosis Chain (chain 100), and drops one that says Ethereum mainnet', async () => {
      plugIn()
      const asked: string[] = []
      const fetch = vi.fn(async (url: string, init?: RequestInit) => {
        if (String(init?.body).includes('eth_chainId')) asked.push(url)
        return answerWith(url === A ? '0x1' : '0x64')
      })
      const client = startHeliosLightClient(OWN, fetch as never, () => {}, 'direct', undefined, async () => FRESH)
      await settled(client, 'synced')
      expect(asked.sort()).toEqual([A, B].sort())
      await globalThis.fetch(new Request('https://direct-gnosis-execution.orivon.invalid', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"eth_getProof","params":[]}' }))
      expect(fetch.mock.calls.filter(([, init]) => !String(init?.body).includes('eth_chainId')).map(([url]) => url)).toEqual([B])
    })

    it('fails with a sentence that names the chain and the server masked when none of them is Gnosis Chain', async () => {
      const factory = plugIn()
      const client = startHeliosLightClient(OWN, (async () => answerWith('0x1')) as never, () => {}, 'direct', undefined, async () => FRESH)
      await settled(client, 'failed')
      expect(client.status()).toMatchObject({ state: 'failed', reason: 'gnosis.example/•••• is not Gnosis Chain (chain 1); b.gnosis-rpc.example is not Gnosis Chain (chain 1)', ownServersFailed: true })
      expect(factory).not.toHaveBeenCalled()
    })
  })
})

describe('startHeliosLightClient -- stopping a client', () => {
  const clientOf = (): { helios: Helios, asked: string[], destroy: ReturnType<typeof vi.fn<() => Promise<void>>> } => {
    const base = fakeHelios()
    const asked: string[] = []
    const destroy = vi.fn<() => Promise<void>>(async () => {})
    return { helios: { request: async (args) => { asked.push(args.method); return await base.request(args) }, waitSynced: base.waitSynced, destroy }, asked, destroy }
  }
  const NOT_USED = 'no client of this process uses'

  it('destroys the client, says it is off and refuses what it is asked afterwards, in words', async () => {
    const { helios, destroy } = clientOf()
    table.gnosis = vi.fn(async () => helios)
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)
    await settled(client, 'synced')
    await client.stop?.()
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(client.status()).toEqual({ state: 'off' })
    await expect(client.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow('the light client has stopped')
  })

  it('takes its lane from the dispatcher, so the names it gave Helios lead nowhere', async () => {
    const { helios } = clientOf()
    const factory = vi.fn<ClientFactory>(async () => helios)
    table.gnosis = factory
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)
    await settled(client, 'synced')
    const { consensusRpc } = factory.mock.calls[0]?.[0] as ClientOptions
    await expect(globalThis.fetch(new Request(`${consensusRpc}/eth/v1/beacon/headers/finalized`))).resolves.toBeInstanceOf(Response)
    await client.stop?.()
    await expect(globalThis.fetch(new Request(`${consensusRpc}/eth/v1/beacon/headers/finalized`))).rejects.toThrow(NOT_USED)
  })

  it('leaves no timer behind: the head is not refreshed and nothing is reported afterwards', async () => {
    const { helios, asked } = clientOf()
    table.gnosis = vi.fn(async () => helios)
    const reports: unknown[] = []
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, (message) => { reports.push(message) }, 'direct', undefined, async () => FRESH)
    await settled(client, 'synced')
    await client.stop?.()
    const [heard, calls] = [reports.length, asked.length]
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(reports).toHaveLength(heard)
    expect(asked).toHaveLength(calls)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops the tries of a client that failed to start', async () => {
    const factory = vi.fn<ClientFactory>(async () => { throw new Error('the glue could not be loaded') })
    table.gnosis = factory
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)
    await settled(client, 'failed')
    await client.stop?.()
    const tries = factory.mock.calls.length
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(factory.mock.calls).toHaveLength(tries)
    expect(client.status()).toEqual({ state: 'off' })
  })

  it('destroys a client that finished starting after the stop, and never reports it', async () => {
    const { helios, destroy } = clientOf()
    let finish: (value: Helios) => void = () => {}
    table.gnosis = vi.fn(async () => await new Promise<Helios>((resolve) => { finish = resolve }))
    const reports: Array<{ type: string, status?: { state: string } }> = []
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, (message) => { reports.push(message as never) }, 'direct', undefined, async () => FRESH)
    await vi.waitFor(() => { expect(vi.mocked(table.gnosis as ClientFactory)).toHaveBeenCalled() })
    await client.stop?.()
    finish(helios)
    await vi.advanceTimersByTimeAsync(1000)
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(client.status()).toEqual({ state: 'off' })
    expect(reports.some((report) => report.status?.state === 'synced')).toBe(false)
  })

  it('may be called twice', async () => {
    const { helios, destroy } = clientOf()
    table.gnosis = vi.fn(async () => helios)
    const client = startHeliosLightClient(GNOSIS, (async () => answerWith('0x64')) as never, () => {}, 'direct', undefined, async () => FRESH)
    await settled(client, 'synced')
    await Promise.all([client.stop?.(), client.stop?.()])
    expect(destroy).toHaveBeenCalledTimes(1)
  })
})

