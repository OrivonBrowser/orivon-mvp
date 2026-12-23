import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LightClientConfig, LightClientReport } from '../protocol.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../protocol.js'
import { resetHeliosClock } from '../clock.js'
import { CLOCK_BEHIND_REASON } from '../helios-errors.js'

// See light-client.test.ts for why Helios is mocked and how its fake behaves.
vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const CHECKPOINT = `0x${'ab'.repeat(32)}`
const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: CHECKPOINT }

interface HeadAnswer { readonly number: string, readonly timestamp: string }

function fakeHelios (): { request: (args: { method: string, params?: unknown }) => Promise<unknown>, waitSynced: () => Promise<void>, destroy: () => Promise<void>, behavior: { head: () => HeadAnswer } } {
  const behavior = { head: (): HeadAnswer => ({ number: '0x1', timestamp: '0x658c1234' }) }
  return {
    request: async ({ method, params }) => {
      if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'latest') return behavior.head()
      if (method === 'eth_getBlockByNumber' && Array.isArray(params) && params[0] === 'finalized') return { timestamp: '0x658c1234' }
      if (method === 'helios_getCurrentCheckpoint') return `0x${'cd'.repeat(32)}`
      throw new Error(`unexpected method in test: ${method}`)
    },
    waitSynced: async () => {},
    destroy: async () => {},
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
  Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
})

async function synced (client: LightClient): Promise<void> {
  await vi.waitFor(() => { if (client.status().state !== 'synced') throw new Error('not synced yet') }, { timeout: 5_000 })
}

describe('startHeliosLightClient -- servers the person named', () => {
  const KEY = 'FAKE-KEY-0123456789abcdef'
  const A = `https://mainnet.infura.io/v3/${KEY}`
  const B = 'https://b.rpc'
  const OWN: LightClientConfig = { ...CONFIG, executionRpcs: [A, B], consensusRpc: `http://127.0.0.1:5052/k/${KEY}`, ownServers: { execution: true, consensus: true } }
  const answerWith = (id: string): Response => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: id }))
  const failed = async (client: LightClient): Promise<void> => {
    await vi.waitFor(() => { if (client.status().state !== 'failed') throw new Error('not failed yet') }, { timeout: 5_000 })
  }
  /** For a start whose servers rate limit: each request waits them out before it fails, which fake time passes at once. */
  const failedLate = async (client: LightClient): Promise<void> => {
    for (let second = 0; second < 60 && client.status().state !== 'failed'; second++) await vi.advanceTimersByTimeAsync(1_000)
    await failed(client)
  }
  const rpc = '{"jsonrpc":"2.0","id":1,"method":"eth_getProof","params":[]}'
  type Names = { executionRpc: string, consensusRpc: string }
  const heliosNames = (): Names => (vi.mocked(createHeliosProvider).mock.calls as unknown as Array<[Names]>)[0]![0]

  it('asks each of the person\'s servers for its chain, drops one on another chain and sends the proofs to the rest', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const asked: string[] = []
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      asked.push(`${url} ${String(init?.body).includes('eth_chainId') ? 'chain' : 'other'}`)
      return answerWith(url === A ? '0xaa36a7' : '0x1')
    })
    const client = startHeliosLightClient(OWN, fetch as never, () => {})
    await synced(client)
    await globalThis.fetch(new Request(heliosNames().executionRpc, { method: 'POST', body: rpc }))
    expect(asked.filter((entry) => entry.endsWith('chain')).sort()).toEqual([`${A} chain`, `${B} chain`].sort())
    expect(asked.filter((entry) => entry.endsWith('other'))).toEqual([`${B} other`])
  })

  it('reports each call that ended at an execution server: the one that answered with no problem, one that did not with its words, and no address', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(init?.body).includes('eth_chainId')) return answerWith('0x1')
      return url === A ? new Response('no', { status: 403 }) : answerWith('0x1')
    })
    const told: LightClientReport[] = []
    const client = startHeliosLightClient(OWN, fetch as never, (message) => { told.push(message) })
    await synced(client)
    await globalThis.fetch(new Request(heliosNames().executionRpc, { method: 'POST', body: rpc }))
    const servers = told.filter((message) => message.type === 'server')
    expect(servers).toEqual([{ type: 'server', problem: 'answered 403' }, { type: 'server', problem: undefined }])
    expect(JSON.stringify(servers)).not.toContain(KEY)
  })

  it('fails with a sentence naming the server masked when none of them is mainnet, and never starts Helios', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const client = startHeliosLightClient(OWN, (async () => answerWith('0xaa36a7')) as never, () => {})
    await failed(client)
    const status = client.status()
    expect(status).toMatchObject({ state: 'failed', reason: 'mainnet.infura.io/•••• is not Ethereum mainnet (chain 11155111); b.rpc is not Ethereum mainnet (chain 11155111)', ownServersFailed: true })
    expect(createHeliosProvider).not.toHaveBeenCalled()
  })

  it('does not ask Orivon\'s own servers for their chain', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const fetch = vi.fn(async () => answerWith('0xaa36a7'))
    const client = startHeliosLightClient({ ...CONFIG, executionRpcs: OWN.executionRpcs, consensusRpc: OWN.consensusRpc }, fetch as never, () => {})
    await synced(client)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('names the server that broke, masked, with what it answered, when Helios fails with every one of them in trouble', async () => {
    vi.mocked(createHeliosProvider).mockImplementation((async (given: Names) => {
      await globalThis.fetch(new Request(given.executionRpc, { method: 'POST', body: rpc }))
      throw new Error(`error sending request for url (${given.executionRpc}/): status 401`)
    }) as never)
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (String(init?.body).includes('eth_chainId')) return answerWith('0x1')
      return new Response('no', { status: url === A ? 401 : 429 })
    }
    const client = startHeliosLightClient(OWN, fetch as never, () => {})
    await failedLate(client)
    const status = client.status()
    expect(status).toMatchObject({ state: 'failed', reason: 'mainnet.infura.io/•••• answered 401; b.rpc answered 429 (error sending request for url (https://mainnet.infura.io/••••/): status 401)', ownServersFailed: true })
    expect(JSON.stringify(status)).not.toContain(KEY)
  })

  it('says in the log, once and with the address masked, that an execution server which keeps not answering in time is asked last', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
        if (String(init?.body).includes('eth_chainId') || url !== A) return answerWith('0x1')
        return await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }, { once: true }) })
      }
      const client = startHeliosLightClient(OWN, fetch as never, () => {}, 'direct', { syncWaitMs: 8_000, startAfterMs: 0, rpcHedgeMs: 20, rpcAttemptTimeoutMs: 200, beaconSilenceMs: 5_000, beaconHedgeMs: 2_000 })
      await synced(client)
      const ask = async (): Promise<unknown> => {
        const answered = globalThis.fetch(new Request(heliosNames().executionRpc, { method: 'POST', body: rpc }))
        await vi.advanceTimersByTimeAsync(30)
        return await (await answered).json()
      }
      const said = (): string[] => logged.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('execution server'))
      expect(await ask()).toMatchObject({ result: '0x1' })
      expect(said()).toEqual([])
      expect(await ask()).toMatchObject({ result: '0x1' })
      expect(said()).toEqual(['[verifier] an execution server (mainnet.infura.io/••••) did not answer in time; the others are asked first for 2 s'])
      expect(await ask()).toMatchObject({ result: '0x1' })
      expect(await ask()).toMatchObject({ result: '0x1' })
      expect(said()).toHaveLength(1)
      expect(JSON.stringify(logged.mock.calls)).not.toContain(KEY)
    } finally {
      logged.mockRestore()
    }
  })

  it('marks a read that failed with what each server answered while it was tried: a status or a code, masked, and nothing a server said', async () => {
    const helios = fakeHelios()
    const head = helios.request
    helios.request = async (args) => {
      if (args.method !== 'eth_getLogs') return await head(args)
      await globalThis.fetch(new Request(heliosNames().executionRpc, { method: 'POST', body: rpc })).catch(() => {})
      throw new Error('server returned an error response: error code -32602: Archive requests require a personal token')
    }
    vi.mocked(createHeliosProvider).mockResolvedValue(helios as never)
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (String(init?.body).includes('eth_chainId')) return answerWith('0x1')
      if (url === A) return new Response(`Forbidden, key ${KEY}`, { status: 403 })
      throw Object.assign(new Error(`connect ECONNREFUSED ${url}`), { code: 'ECONNREFUSED' })
    }
    const client = startHeliosLightClient(OWN, fetch as never, () => {})
    await synced(client)
    const failure = await client.provider.request({ method: 'eth_getLogs', params: [{}] }).catch((error: unknown) => error as { serverTroubles?: string })
    expect((failure as { serverTroubles?: string }).serverTroubles).toBe('b.rpc could not be reached (ECONNREFUSED); mainnet.infura.io/•••• answered 403')
    expect(JSON.stringify((failure as { serverTroubles?: string }).serverTroubles)).not.toContain(KEY)
  })

  it('says only why, when the one execution server in use cannot be reached, since there are no others to ask first', async () => {
    vi.mocked(createHeliosProvider).mockResolvedValue(fakeHelios() as never)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const fetch = async (_url: string, init?: RequestInit): Promise<Response> => {
        if (String(init?.body).includes('eth_chainId')) return answerWith('0x1')
        throw Object.assign(new Error(`connect ECONNREFUSED ${B}`), { code: 'ECONNREFUSED' })
      }
      const client = startHeliosLightClient({ ...OWN, executionRpcs: [B] }, fetch as never, () => {}, 'direct')
      await synced(client)
      await expect(globalThis.fetch(new Request(heliosNames().executionRpc, { method: 'POST', body: rpc }))).rejects.toThrow()
      expect(logged.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('execution server'))).toEqual(['[verifier] an execution server (b.rpc) could not be reached (ECONNREFUSED)'])
    } finally {
      logged.mockRestore()
    }
  })

  it('reads the execution lane in Helios\'s words as the server still in use, not the first one named, once that one was dropped', async () => {
    vi.mocked(createHeliosProvider).mockImplementation((async (given: Names) => {
      await globalThis.fetch(new Request(given.executionRpc, { method: 'POST', body: rpc }))
      throw new Error(`error sending request for url (${given.executionRpc}/): status 429`)
    }) as never)
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (String(init?.body).includes('eth_chainId')) return answerWith(url === A ? '0xaa36a7' : '0x1')
      return new Response('no', { status: 429 })
    }
    const client = startHeliosLightClient(OWN, fetch as never, () => {})
    await failedLate(client)
    const status = client.status()
    expect(status).toMatchObject({ state: 'failed', reason: 'b.rpc answered 429 (error sending request for url (https://b.rpc/): status 429)' })
    expect(JSON.stringify(status)).not.toContain('infura')
  })

  it('does not name a server that was in trouble in an earlier attempt when this attempt fails before asking any', async () => {
    let attempts = 0
    vi.mocked(createHeliosProvider).mockImplementation((async (given: Names) => {
      attempts++
      if (attempts > 1) throw new Error('could not fetch bootstrap: error sending request: status: 404')
      await globalThis.fetch(new Request(given.executionRpc, { method: 'POST', body: rpc }))
      throw new Error('error sending request: status 429')
    }) as never)
    const fetch = async (_url: string, init?: RequestInit): Promise<Response> => String(init?.body).includes('eth_chainId') ? answerWith('0x1') : new Response('no', { status: 429 })
    const client = startHeliosLightClient(OWN, fetch as never, () => {})
    await failedLate(client)
    expect(client.status()).toMatchObject({ state: 'failed', reason: 'mainnet.infura.io/•••• answered 429; b.rpc answered 429 (error sending request: status 429)' })
    await vi.advanceTimersByTimeAsync(5_000 + 100)
    await vi.waitFor(() => { if (attempts < 2 || client.status().state !== 'failed') throw new Error('not failed a second time yet') }, { timeout: 5_000 })
    expect(client.status()).toMatchObject({ state: 'failed', reason: 'could not fetch bootstrap: error sending request: status: 404' })
  })

  it('does not fold a server\'s trouble in while another of them is well', async () => {
    vi.mocked(createHeliosProvider).mockImplementation((async (given: Names) => {
      await globalThis.fetch(new Request(given.executionRpc, { method: 'POST', body: rpc }))
      throw new Error('sync failed')
    }) as never)
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (String(init?.body).includes('eth_chainId')) return answerWith('0x1')
      return url === A ? new Response('no', { status: 401 }) : answerWith('0x1')
    }
    const client = startHeliosLightClient(OWN, fetch as never, () => {})
    await failed(client)
    expect(client.status()).toMatchObject({ state: 'failed', reason: 'sync failed' })
    expect(client.status()).not.toHaveProperty('ownServersFailed')
  })

  it('leaves Orivon\'s servers\' failures as they read, whatever answered', async () => {
    vi.mocked(createHeliosProvider).mockImplementation((async (given: Names) => {
      await globalThis.fetch(new Request(given.executionRpc, { method: 'POST', body: rpc }))
      throw new Error('sync failed')
    }) as never)
    const client = startHeliosLightClient({ ...CONFIG, executionRpcs: OWN.executionRpcs, consensusRpc: OWN.consensusRpc }, (async () => new Response('no', { status: 503 })) as never, () => {})
    await failed(client)
    expect(client.status()).toMatchObject({ state: 'failed', reason: 'sync failed' })
    expect(client.status()).not.toHaveProperty('ownServersFailed')
  })

  it('shows the lane names Helios quotes as the servers, with no key in the failed reason', async () => {
    vi.mocked(createHeliosProvider).mockImplementation((async (given: Names) => {
      throw new Error(`could not fetch bootstrap: error sending request for url (${given.consensusRpc}/eth/v1/beacon/light_client/bootstrap/0x01) caused by https://mainnet.infura.io/v3/${KEY}`)
    }) as never)
    const client = startHeliosLightClient(OWN, (async () => answerWith('0x1')) as never, () => {})
    await failed(client)
    const status = client.status()
    expect(status).toMatchObject({ state: 'failed', reason: 'could not fetch bootstrap: error sending request for url (http://127.0.0.1:5052/••••/eth/v1/beacon/light_client/bootstrap/0x01) caused by https://mainnet.infura.io/••••' })
    expect(JSON.stringify(status)).not.toContain(KEY)
  })

  describe('whose servers a failure is blamed on', () => {
    const troubleOf = (config: LightClientConfig, error: string, answer: (url: string, init?: RequestInit) => Promise<Response>): LightClient => {
      vi.mocked(createHeliosProvider).mockImplementation((async (given: Names) => {
        await globalThis.fetch(new Request(given.executionRpc, { method: 'POST', body: rpc })).catch(() => {})
        throw new Error(error)
      }) as never)
      return startHeliosLightClient(config, answer as never, () => {})
    }
    const refuse = async (_url: string, init?: RequestInit): Promise<Response> => String(init?.body).includes('eth_chainId') ? answerWith('0x1') : new Response('no', { status: 429 })

    it('blames the person\'s beacon server when it would not give the bootstrap, whatever else it answered', async () => {
      vi.mocked(createHeliosProvider).mockImplementation((async () => { throw new Error('could not fetch bootstrap: rpc error on method: bootstrap, message: error sending request') }) as never)
      const client = startHeliosLightClient({ ...OWN, ownServers: { execution: false, consensus: true } }, (async () => answerWith('0x1')) as never, () => {})
      await failed(client)
      expect(client.status()).toMatchObject({ state: 'failed', ownServersFailed: true })
    })

    it('does not blame a beacon server that is Orivon\'s for the person\'s own execution servers', async () => {
      vi.mocked(createHeliosProvider).mockImplementation((async () => { throw new Error('could not fetch bootstrap: rpc error on method: bootstrap, message: error sending request') }) as never)
      const client = startHeliosLightClient({ ...OWN, ownServers: { execution: true, consensus: false } }, (async () => answerWith('0x1')) as never, () => {})
      await failed(client)
      expect(client.status()).not.toHaveProperty('ownServersFailed')
    })

    it('does not blame the person when only their beacon server is theirs and Orivon\'s execution servers are the ones in trouble', async () => {
      const client = troubleOf({ ...CONFIG, executionRpcs: ['https://eth.drpc.example', 'https://mev.example'], consensusRpc: OWN.consensusRpc, ownServers: { execution: false, consensus: true } }, 'error sending request: status 429', refuse)
      await failedLate(client)
      expect(client.status()).toMatchObject({ state: 'failed', reason: 'error sending request: status 429' })
      expect(client.status()).not.toHaveProperty('ownServersFailed')
    })

    it('does not blame the person for a clock that is behind, whatever their servers answered', async () => {
      const client = troubleOf(OWN, 'sync failed: invalid timestamp', async (url, init) => {
        if (String(init?.body).includes('eth_chainId')) return answerWith('0x1')
        throw new Error(`no route to ${url}`)
      })
      await failed(client)
      expect(client.status()).toMatchObject({ state: 'failed', reason: CLOCK_BEHIND_REASON })
      expect(client.status()).not.toHaveProperty('ownServersFailed')
    })
  })

  it('logs a refresh failure without the key, and answers a failed call without it', async () => {
    const helios = fakeHelios()
    vi.mocked(createHeliosProvider).mockResolvedValue({
      ...helios,
      request: async (args: { method: string, params?: unknown }) => {
        if (args.method === 'eth_call') throw new Error(`error sending request for url (https://direct-execution.orivon.invalid/) and ${A}`)
        return await helios.request(args)
      }
    } as never)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const client = startHeliosLightClient(OWN, (async () => answerWith('0x1')) as never, () => {})
      await synced(client)
      helios.behavior.head = () => { throw new Error(`fetch failed: ${A}`) }
      await vi.advanceTimersByTimeAsync(60_000 + 100)
      const rejection = await client.provider.request({ method: 'eth_call' }).catch((error: unknown) => error as Error) as Error
      expect(rejection.message).toBe('error sending request for url (https://mainnet.infura.io/••••/) and https://mainnet.infura.io/••••')
      expect(JSON.stringify(logged.mock.calls)).not.toContain(KEY)
      expect(JSON.stringify(logged.mock.calls)).toContain('light client refresh failed')
    } finally {
      logged.mockRestore()
    }
  })
})

